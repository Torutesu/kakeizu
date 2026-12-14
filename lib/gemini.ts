import { FamilyTreeData } from '../utils/familyDataProcessor'

export interface KosekiAnalysisResult {
  progress?: { completed: number; total: number }
  pending?: boolean
  continue?: boolean
  success: boolean
  data?: FamilyTreeData
  error?: string
  /** 解析の対象になったファイル。複数枚を1通としてまとめた場合は全枚数分が入る */
  fileIds?: string[]
}

export interface AnalyzeOptions {
  /** プロバイダの明示指定（省略時はサーバー設定の自動チェーン） */
  provider?: 'gemini' | 'anthropic' | 'openai'
  /** モデルIDの明示指定（providerとセットで使用） */
  model?: string
  /** 保存済み結果を破棄して有料の再解析を明示的に行う場合だけ指定 */
  force?: boolean
}

/** 解析結果の人物・戸籍に、読み取り元のファイルidを付ける */
function stampSourceFiles(data: FamilyTreeData, fileIds: string[]): FamilyTreeData {
  return {
    ...data,
    people: data.people.map(person => ({ ...person, source_file_ids: person.source_file_ids?.length ? person.source_file_ids : fileIds })),
    ...(data.registries
      ? {
          registries: data.registries.map(registry => ({
            ...registry,
            source_file_ids: fileIds,
          })),
        }
      : {}),
  }
}

/**
 * クライアント側から呼び出す戸籍書類解析サービス。
 * 解析対象はストレージに保存済みのファイルで、AIプロバイダのAPIキーはブラウザに送られず
 * /api/analyze-koseki のサーバー側でのみ使用される。
 */
export async function analyzeStoredKoseki(
  projectId: string,
  fileId: string,
  options?: AnalyzeOptions,
  onPartial?: (data: FamilyTreeData, progress?: { completed: number; total: number }) => void
): Promise<KosekiAnalysisResult> {
  try {
    let response = await fetch('/api/analyze-koseki', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, fileId, ...options }),
    })
    // 解析はサーバーで続く。画面を閉じても戸籍一覧から同じ結果を取得できる。
    let delivered = -1
    const deadline = Date.now() + 6 * 60 * 60_000
    while ([202, 429].includes(response.status) && Date.now() < deadline) {
      if (response.status === 429) {
        const retry = Number(response.headers.get('Retry-After'))
        if (!Number.isFinite(retry) || retry <= 0 || retry > 600) break
        await new Promise(resolve => setTimeout(resolve, retry * 1000))
        response = await fetch('/api/analyze-koseki', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, fileId, ...options, force: false }) })
        continue
      }
      const status = await response.json() as KosekiAnalysisResult
      if (status.data && status.progress && status.progress.completed > delivered) {
        delivered = status.progress.completed
        onPartial?.(stampSourceFiles(status.data, status.fileIds ?? [fileId]), status.progress)
      }
      if (status.continue) {
        response = await fetch('/api/analyze-koseki', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, fileId, ...options, force: false }) })
        continue
      }
      await new Promise(resolve => setTimeout(resolve, 3000))
      response = await fetch(`/api/analyze-koseki?${new URLSearchParams({ projectId, fileId, ...(delivered >= 0 ? { received: String(delivered) } : {}), ...(options?.provider ? { provider: options.provider } : {}), ...(options?.model ? { model: options.model } : {}) })}`, { cache: 'no-store' })
    }
    if (response.status === 202) return { success: false, error: '解析中です。後ほど戸籍一覧から再開してください。' }
    // 解析は数分かかることがあり、その間にログインの期限が切れうる。
    // 本文がJSONとは限らないため、状態コードから先に判断する
    if (response.status === 401) {
      return {
        success: false,
        error: 'ログインの有効期限が切れました。再度ログインしてから解析してください。',
      }
    }
    const result = (await response.json()) as KosekiAnalysisResult
    // どの書類から読み取ったかを記録する。相続実務では記載の根拠に遡れることが要る。
    // AIは自分がどのファイルを読んでいるかを知らないため、ここで付ける
    if (result.data) {
      // 複数枚を1通としてまとめた場合、出典は束の全ファイルになる
      result.data = stampSourceFiles(result.data, result.fileIds ?? [fileId])
    }
    return result
  } catch {
    return {
      success: false,
      error: '通信が中断されました。解析は継続している場合があります。戸籍一覧から再開してください。',
    }
  }
}
