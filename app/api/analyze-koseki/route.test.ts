// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ after: vi.fn(), create: vi.fn(), run: vi.fn(), rate: vi.fn() }))
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: mocks.after }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: mocks.create }))
vi.mock('@/lib/analysis', () => ({ runKosekiAnalysis: mocks.run }))
vi.mock('@/lib/security/rateLimit', () => ({ checkAnalysisRateLimit: mocks.rate }))
import { POST, GET } from './route'

const file = { id: 'f', storage_path: 'private/f.pdf', file_size: 16, mime_type: 'application/pdf', page_number: 1 }
let canModify: boolean
let claimed: boolean
let finished: boolean
let rpc: ReturnType<typeof vi.fn>
let query: ReturnType<typeof vi.fn>
beforeEach(() => {
  vi.clearAllMocks(); canModify = true; claimed = true; finished = true
  rpc = vi.fn(async (name: string) => ({ data: name === 'can_edit_project' ? true : name === 'can_modify_koseki_file' ? canModify : name === 'finish_koseki_analysis' ? finished : { claimed, status: 'running', lease_until: new Date(Date.now() + 60_000).toISOString(), lease_token: 'token' } }))
  query = vi.fn((table: string) => {
    const q = { select: () => q, eq: () => q, order: () => q, update: () => q, in: () => q,
      maybeSingle: async () => ({ data: table === 'koseki_files' ? { id: 'f', document_group_id: 'g' } : null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [file] }) }
    return q
  })
  mocks.create.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) }, rpc, from: query,
    storage: { from: () => ({ download: async () => ({ data: new Blob(['%PDF-1.7xxxxxxxx']) }) }) } })
  mocks.rate.mockResolvedValue({ allowed: true })
  mocks.run.mockResolvedValue({ success: true, data: { people: [], families: [] }, provider: 'openrouter', model: 'fixed' })
})
const post = () => POST(new NextRequest('http://localhost/api/analyze-koseki', { method: 'POST', body: JSON.stringify({ projectId: 'p', fileId: 'f' }) }))
it('応答後に解析し、ブラウザが受け取らなくても結果をDBへ保存する', async () => {
  expect((await post()).status).toBe(202)
  expect(mocks.run).not.toHaveBeenCalled()
  await mocks.after.mock.calls[0][0]()
  expect(mocks.run).toHaveBeenCalledOnce()
  expect(rpc).toHaveBeenCalledWith('finish_koseki_analysis', expect.objectContaining({ p_result: { people: [], families: [] }, p_token: 'token' }))
})
it('別タブですでに実行中なら二重にAIへ送らない', async () => {
  claimed = false
  expect((await post()).status).toBe(202)
  expect(mocks.after).not.toHaveBeenCalled()
})
it('保管期間・原本権限が失効したら開始も結果照会も拒否する', async () => {
  canModify = false
  expect((await post()).status).toBe(403)
  expect((await GET(new NextRequest('http://localhost/api/analyze-koseki?projectId=p&fileId=f'))).status).toBe(403)
  expect(mocks.after).not.toHaveBeenCalled()
})
it('解析例外の本文を保存せず、再開できる失敗にする', async () => {
  mocks.run.mockRejectedValue(new Error('SECRET_PERSON'))
  await post(); await mocks.after.mock.calls[0][0]()
  const call = rpc.mock.calls.find(([name]) => name === 'finish_koseki_analysis')
  expect(JSON.stringify(call)).not.toContain('SECRET_PERSON')
  expect(call?.[1]).toMatchObject({ p_result: null })
})
it('受信済みの途中結果だけ転送を省き、新しい進捗と最終結果は必ず返す', async () => {
  await post()
  const input_key = rpc.mock.calls.find(([name]) => name === 'claim_koseki_analysis')![1].p_input_key
  const job = { input_key, status: 'running', lease_until: new Date(Date.now() + 60000).toISOString(),
    progress: { completed: 1, total: 2 }, result: { people: [{ id: 'p' }], families: [] } }
  const from = query.getMockImplementation()!
  query.mockImplementation(table => table === 'koseki_analysis_jobs'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: job }) }) }) } : from(table))
  const poll = async (suffix: string) => (await GET(new NextRequest('http://localhost/api/analyze-koseki?projectId=p&fileId=f' + suffix))).json()
  expect(await poll('')).toMatchObject({ data: job.result })
  expect(await poll('&received=1')).not.toHaveProperty('data')
  job.status = 'queued'
  expect(await poll('&received=1')).toEqual({ success: false, pending: true, continue: true })
  job.progress.completed++
  expect(await poll('&received=1')).toMatchObject({ data: job.result })
  job.status = 'success'
  expect(await poll('&received=2')).toMatchObject({ success: true, data: job.result })
})

it.each([{ provider: 'gemini' }, { model: 'other' }])('固定環境では指定 %o を保存済み結果の取得・更新より先に拒否する', async override => {
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'fixed')
  try {
    const response = await POST(new NextRequest('http://localhost/api/analyze-koseki', {
      method: 'POST', body: JSON.stringify({ projectId: 'p', fileId: 'f', ...override, force: true }),
    }))
    expect(response.status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
    expect(mocks.rate).not.toHaveBeenCalled()
    expect(mocks.after).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllEnvs()
  }
})
