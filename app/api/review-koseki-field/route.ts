import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { checkAnalysisRateLimit } from '@/lib/security/rateLimit'
import { isAllowedKosekiMimeType, validateFileContent } from '@/lib/security/fileValidation'
import { reviewFieldSchema, sourceRegionSchema } from '@/utils/fieldEvidence'
import { reviewPage, reviewInput } from '@/lib/analysis/fieldReview'
import { runOpenRouterFieldReview } from '@/lib/analysis/openrouterSample'
import { analysisUserMessage } from '@/lib/analysis/userMessage'
export const runtime = 'nodejs'
export const maxDuration = 300
const identity = z.object({ projectId: z.string().uuid(), fileId: z.string().uuid(), page: z.number().int().min(1).max(20) })
const reviewRequest = identity.extend({ field: reviewFieldSchema, region: sourceRegionSchema.refine(r => r.width * r.height <= 0.6, '項目の範囲を指定してください') })
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers })
export async function GET(request: NextRequest) { return handle(request, true) }
export async function POST(request: NextRequest) { return handle(request, false) }
async function handle(request: NextRequest, preview: boolean) {
  try {
    const raw = preview ? { projectId: request.nextUrl.searchParams.get('projectId'), fileId: request.nextUrl.searchParams.get('fileId'), page: Number(request.nextUrl.searchParams.get('page')) } : await request.json()
    const parsed = preview ? identity.safeParse(raw) : reviewRequest.safeParse(raw)
    if (!parsed.success) return fail('対象ページと範囲を確認してください。', 400)
    const { projectId, fileId, page } = parsed.data
    const db = await createSupabaseServerClient()
    const { data: { user } } = await db.auth.getUser()
    if (!user) return fail('ログインが必要です。', 401)
    const access = await db.rpc('can_edit_project', { p_project: projectId })
    if (access.error || access.data !== true) return fail('編集権限がありません。', 403)
    const permission = await db.rpc('can_modify_koseki_file', { p_file: fileId })
    if (permission.error || permission.data !== true) return fail('原本の保管期間またはアクセス権限を確認してください。', 403)
    const { data: row, error } = await db.from('koseki_files').select('storage_path,mime_type,file_size').eq('id', fileId).eq('project_id', projectId).maybeSingle()
    if (error || !row) return fail('対象の原本が見つかりません。', 404)
    if (!isAllowedKosekiMimeType(row.mime_type) || row.file_size > 20 * 1024 * 1024) return fail('原本の形式・サイズを確認してください。', 400)
    // 画像化にも資源を使うため、プレビューを含め既存の利用者別上限で保護する。
    const rate = await checkAnalysisRateLimit(db)
    if (!rate.allowed) return fail(`リクエストが多すぎます。${rate.retryAfterSeconds}秒後に再試行してください。`, 429)
    const downloaded = await db.storage.from('koseki').download(row.storage_path)
    if (downloaded.error || !downloaded.data) return fail('原本を読み込めませんでした。', 403)
    const bytes = Buffer.from(await downloaded.data.arrayBuffer())
    if (bytes.length !== row.file_size || bytes.length > 20 * 1024 * 1024 || !validateFileContent(new Uint8Array(bytes.subarray(0,16)), row.mime_type)) return fail('原本の形式・サイズが一致しません。', 400)
    const image = await reviewPage({ mimeType: row.mime_type, base64Data: bytes.toString('base64') }, page)
    if (preview) return new Response(new Uint8Array(image), { headers: { ...headers, 'Content-Type': 'image/png' } })
    const { field, region } = reviewRequest.parse(raw)
    const result = await runOpenRouterFieldReview(await reviewInput(image, region), field)
    if (!result.success) return fail(analysisUserMessage(result.error), 422)
    return NextResponse.json({ success: true, evidence: { id: crypto.randomUUID(), field, fileId, page, region, kind: 'review', value: null, uncertain: true, result: result.result } }, { headers })
  } catch (error) {
    if (error instanceof Error && ['INVALID_PAGE', 'PDF_PAGE_LIMIT'].includes(error.message)) return fail('指定したページを表示できません。原本のページ数を確認してください。', 400)
    // 原本、署名URL、プロバイダの応答本文をログへ残さない。
    return fail('項目の再確認を完了できませんでした。保存済みの値は変更していません。', 503)
  }
}
