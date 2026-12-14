import { hasFixedAnalysisModel } from '@/lib/analysis/modelPolicy'
import { canonicalJson } from '@/utils/mergeTreeChanges'
import { createHash } from 'node:crypto'
import { after, NextRequest, NextResponse } from 'next/server'
import { runAnalysisStep } from '@/lib/analysis/step'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { validateFileContent, isAllowedKosekiMimeType } from '@/lib/security/fileValidation'
import { checkAnalysisRateLimit } from '@/lib/security/rateLimit'

export const runtime = 'nodejs'
// 300秒内に1単位を確定し、長い書類は領域ごとに再開する。
export const maxDuration = 300

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024 // 20MB
// 1通の戸籍としてまとめて送れる合計サイズ。プロバイダの1リクエスト上限を超えないようにする
const MAX_TOTAL_SIZE_BYTES = 20 * 1024 * 1024
// 1通あたりの最大枚数。これを超える束は、取り込み方の誤りとして扱う
const MAX_PAGES_PER_DOCUMENT = 20

/**
 * ストレージに保存済みの戸籍書類（PDF・画像）を解析する。
 * クライアントから直接ファイルを受け取らず、案件に紐づく保存済みファイルのみを
 * 対象にすることで、権限のない解析実行（APIキーの無断利用）を防ぐ。
 * さらにユーザー単位のレート制限と、ファイル実体のマジックバイト検証を行う。
 */
export async function POST(request: NextRequest) { return handle(request, false) }
export async function GET(request: NextRequest) { return handle(request, true) }

async function handle(request: NextRequest, readOnly: boolean) {
  const startedAt = performance.now()
  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'ログインが必要です' },
        { status: 401 }
      )
    }

    let body: { projectId?: unknown; fileId?: unknown; provider?: unknown; model?: unknown; force?: unknown }
    try {
      body = readOnly ? { projectId: request.nextUrl.searchParams.get('projectId'), fileId: request.nextUrl.searchParams.get('fileId'), provider: request.nextUrl.searchParams.get('provider') ?? undefined, model: request.nextUrl.searchParams.get('model') ?? undefined } : await request.json()
    } catch {
      return NextResponse.json(
        { success: false, error: 'リクエスト形式が不正です' },
        { status: 400 }
      )
    }

    const { projectId, fileId } = body
    if (typeof projectId !== 'string' || typeof fileId !== 'string') {
      return NextResponse.json(
        { success: false, error: '案件IDとファイルIDが必要です' },
        { status: 400 }
      )
    }

    // 実行できない指定で保存済み結果を置き換えない。
    if (hasFixedAnalysisModel() && (body.provider !== undefined || body.model !== undefined)) {
      return NextResponse.json({ success: false, error: '解析モデルは固定です。画面を更新し、既定の設定で取り込んでください。' }, { status: 400 })
    }

    // 任意: プロバイダ・モデルの明示指定（モデル比較・再解析用）
    let override: { provider: string; model?: string } | undefined
    if (body.provider !== undefined) {
      if (
        typeof body.provider !== 'string' ||
        !['gemini', 'anthropic', 'openai'].includes(body.provider)
      ) {
        return NextResponse.json(
          { success: false, error: 'providerは gemini / anthropic / openai のいずれかです' },
          { status: 400 }
        )
      }
      if (body.model !== undefined) {
        if (typeof body.model !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(body.model)) {
          return NextResponse.json(
            { success: false, error: 'modelの形式が不正です' },
            { status: 400 }
          )
        }
      }
      override = {
        provider: body.provider,
        model: typeof body.model === 'string' ? body.model : undefined,
      }
    }

    // 戸籍は機微情報のため、対象案件の編集権限を必ず確認する
    const { data: canEdit, error: permissionError } = await supabase.rpc('can_edit_project', {
      p_project: projectId,
    })
    if (permissionError || canEdit !== true) {
      return NextResponse.json(
        { success: false, error: 'この案件を編集する権限がありません' },
        { status: 403 }
      )
    }

    // RLSにより、アクセスできない案件のファイルはそもそも取得できない
    const { data: targetRow, error: fileError } = await supabase
      .from('koseki_files')
      .select('id, document_group_id')
      .eq('id', fileId)
      .eq('project_id', projectId)
      .maybeSingle()

    if (fileError || !targetRow) {
      return NextResponse.json(
        { success: false, error: '対象のファイルが見つかりません' },
        { status: 404 }
      )
    }

    // 1通の戸籍が複数枚に分かれている場合は、束ごとまとめて解析する。
    // 1枚ずつ解析して後から名寄せすると、ページをまたぐ続柄・改製の関係が読めない
    const { data: groupRows, error: groupError } = await supabase
      .from('koseki_files')
      .select('id, storage_path, file_size, mime_type, page_number')
      .eq('project_id', projectId)
      .eq('document_group_id', targetRow.document_group_id)
      .order('page_number', { ascending: true }).order('id', { ascending: true })

    if (groupError || !groupRows || groupRows.length === 0) {
      return NextResponse.json(
        { success: false, error: '対象のファイルが見つかりません' },
        { status: 404 }
      )
    }

    if (groupRows.length > MAX_PAGES_PER_DOCUMENT) {
      return NextResponse.json(
        {
          success: false,
          error: `1通の戸籍にまとめられるのは${MAX_PAGES_PER_DOCUMENT}枚までです`,
        },
        { status: 400 }
      )
    }

    const totalSize = groupRows.reduce((sum, row) => sum + (row.file_size as number), 0)
    if (groupRows.some(row => (row.file_size as number) > MAX_FILE_SIZE_BYTES)) {
      return NextResponse.json(
        { success: false, error: 'ファイルサイズが上限（20MB）を超えています' },
        { status: 400 }
      )
    }
    if (totalSize > MAX_TOTAL_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error:
            'まとめて解析するファイルの合計が上限（20MB）を超えています。枚数を減らすか、解像度を下げてください',
        },
        { status: 400 }
      )
    }

    const fileIds = groupRows.map(row => row.id as string)
    // キャッシュにも元ファイル全件の読取り権限を要求する（30日経過・担当解除も含む）。
    // 3秒ごとの進捗の照会でも通るため、1枚ずつ待たずにまとめて問い合わせる（最大20枚）
    const permissions = await Promise.all(
      fileIds.map(id => supabase.rpc('can_modify_koseki_file', { p_file: id }))
    )
    if (permissions.some(({ data: allowed, error }) => error || allowed !== true)) {
      return NextResponse.json({ success: false, error: '原本を利用する権限または保管期間を確認してください' }, { status: 403 })
    }
    const inputKey = createHash('sha256').update(canonicalJson({ revision: 3, groupRows, override: override ?? null,
      configuration: Object.fromEntries(['OPENROUTER_PRODUCTION_MODEL', 'OPENROUTER_SAMPLE_MODEL', 'GEMINI_MODEL', 'ANALYSIS_PROVIDER', 'ANALYSIS_ENSEMBLE', 'AI_SAMPLE_ONLY', 'AI_NO_TRAINING_CONFIRMED', 'OPENROUTER_SAFETY_RETENTION_ACCEPTED'].map(key => [key, process.env[key] ?? null])),
    })).digest('hex')
    const present = (job: { status: string; result: unknown; error: string | null; lease_until: string; input_key: string; progress?: { completed?: number; total?: number } }) => {
      // 同じ途中結果を3秒ごとに転送しない。別タブの初回照会と完了・失敗では必ず結果を返す。
      const received = readOnly ? request.nextUrl.searchParams.get('received') : null
      const unchanged = job.progress?.completed !== undefined && received === String(job.progress.completed)
      const partial = unchanged ? {} : { data: job.result, fileIds, progress: job.progress }
      if (job.status === 'running' && new Date(job.lease_until).getTime() > Date.now()) return NextResponse.json({ success: false, pending: true, ...(job.input_key === inputKey ? partial : {}) }, { status: 202 })
      if (job.input_key !== inputKey) return NextResponse.json({ success: false, error: '原本または設定が変わりました。戸籍一覧から再開してください。' }, { status: 422 })
      if (job.status === 'success' && job.input_key === inputKey) return NextResponse.json({ success: true, data: job.result, fileIds })
      if (job.status === 'queued') return NextResponse.json({ success: false, pending: true, continue: true, ...partial }, { status: 202 })
      return NextResponse.json({ success: false, data: job.result, fileIds, error: job.error ?? '処理が中断されました。戸籍一覧から再開してください。' }, { status: 422 })
    }
    if (readOnly) {
      const { data: job, error } = await supabase.from('koseki_analysis_jobs').select('status,result,error,lease_until,input_key,progress').eq('file_id', fileIds[0]).maybeSingle()
      if (error) return NextResponse.json({ success: false, error: '解析状況を確認できませんでした' }, { status: 503 })
      if (!job) return NextResponse.json({ success: false, error: '解析を開始してください' }, { status: 404 })
      return present(job)
    }
    // 再開は新しいAI呼出しではない。回数制限で保存済み結果の回収を妨げない。
    if (body.force !== true) {
      const { data: cached, error } = await supabase.from('koseki_analysis_jobs').select('status,result,error,lease_until,input_key,progress').eq('file_id', fileIds[0]).maybeSingle()
      if (error) return NextResponse.json({ success: false, error: '解析状況を確認できませんでした' }, { status: 503 })
      if (cached && ((cached.status === 'success' && cached.input_key === inputKey) ||
        (cached.status === 'running' && new Date(cached.lease_until).getTime() > Date.now()))) return present(cached)
    }
    // 高コストなAI呼び出しの乱用を防ぐ（ユーザー単位・DBで分散カウント）
    // 確認できない場合は通さない（保護が消えたまま気づかない事態を避ける）
    let rateLimit
    try {
      rateLimit = await checkAnalysisRateLimit(supabase)
    } catch {
      return NextResponse.json(
        {
          success: false,
          error: 'レート制限を確認できないため解析を中止しました。管理者にお問い合わせください。',
        },
        { status: 503 }
      )
    }
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `解析リクエストが多すぎます。${rateLimit.retryAfterSeconds}秒後に再試行してください`,
        },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
      )
    }


    const { data: job, error: claimError } = await supabase.rpc('claim_koseki_analysis', {
      p_file: fileIds[0], p_files: fileIds, p_input_key: inputKey, p_force: body.force === true,
    })
    if (claimError || !job) return NextResponse.json({ success: false, error: '解析の開始を保存できませんでした' }, { status: 503 })
    if (!job.claimed) return present(job)
    after(async () => {
      try {
        // 束のファイルを並べて取得する（ページ順は保つ）。1枚ずつ待つと、続きの領域を読むたびに
        // 全ページの取得時間が積み重なり、300秒の中でAIに使える時間が減っていた
        const parts = await Promise.all(groupRows.map(async row => {
          const mimeType = row.mime_type as string
          if (!isAllowedKosekiMimeType(mimeType)) {
            throw new Error('対応していないファイル形式です')
          }

          const { data: blob, error: downloadError } = await supabase.storage
            .from('koseki')
            .download(row.storage_path as string)

          if (downloadError || !blob) {
            throw new Error('ファイルの読み込みに失敗しました')
          }

          // 拡張子・Content-Type偽装への防御: 実体のマジックバイトが申告形式と一致するか検証する
          const fileBuffer = Buffer.from(await blob.arrayBuffer())
          if (fileBuffer.length > MAX_FILE_SIZE_BYTES || fileBuffer.length !== row.file_size) throw new Error('ファイルサイズが一致しません')
          if (!validateFileContent(new Uint8Array(fileBuffer.subarray(0, 16)), mimeType)) {
            throw new Error('ファイルの内容が形式と一致しません')
          }

          return { base64Data: fileBuffer.toString('base64'), mimeType }
        }))

        const result = await runAnalysisStep({ parts }, job.result, job.progress, fileIds, override, startedAt + 10_000)
        const { data: finished, error } = await supabase.rpc('finish_koseki_analysis', {
          p_file: fileIds[0], p_token: job.lease_token,
          p_result: result.data ?? null,
          p_error: result.error ?? null,
          p_progress: result.progress ?? null, p_continue: result.continue ?? false,
          p_model: result.model ?? null,
        })
        if (error || finished !== true) {
          console.error('解析結果を保存できませんでした')
          return
        }
      } catch {
        // 例外本文には戸籍やプロバイダ応答が混ざるため保存・表示しない。
        await supabase.rpc('finish_koseki_analysis', { p_file: fileIds[0], p_token: job.lease_token,
          p_result: job.result ?? null, p_progress: job.progress ?? null, p_error: '解析を完了できませんでした。戸籍一覧から再開してください。' })
      }
    })
    return NextResponse.json({ success: false, pending: true }, { status: 202 })
  } catch (error) {
    // 調べる手掛かりは残す。ただしメッセージは書かない（戸籍の内容や氏名が混ざりうるため）。
    // 種類・コードと、投げた場所（スタックの先頭のファイルと行）だけを出す
    const name = error instanceof Error ? error.name : typeof error
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined
    const at = error instanceof Error ? error.stack?.split('\n')[1]?.trim() : undefined
    console.error('戸籍解析処理で予期しないエラーが発生しました', { name, code, at })
    return NextResponse.json(
      {
        success: false,
        error: '解析処理を完了できませんでした。時間をおいて再解析してください。続く場合は管理者にご連絡ください。',
      },
      { status: 500 }
    )
  }
}
