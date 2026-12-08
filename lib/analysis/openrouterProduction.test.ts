// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runKosekiAnalysis } from './index'
import { runOpenRouterProduction, runOpenRouterEventDraft, runOpenRouterLayoutDraft } from './openrouterSample'

// 外部通信はすべてモック。見本ハッシュと一致しない架空入力で本番ゲートを検証する。
const input = { parts: [{ mimeType: 'application/pdf', base64Data: Buffer.from('%PDF-fictional').toString('base64') }] }
const fetchMock = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('AI_SAMPLE_ONLY', 'false')
  vi.stubEnv('AI_NO_TRAINING_CONFIRMED', 'true')
  vi.stubEnv('OPENROUTER_SAFETY_RETENTION_ACCEPTED', 'true')
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'google/gemini-4-carbon')
  vi.stubEnv('OPENROUTER_API_KEY', 'fake-key')
  vi.stubEnv('OPENROUTER_SAMPLE_MODEL', 'google/gemini-4-carbon')
  vi.stubEnv('GEMINI_API_KEY', 'must-not-use')
  vi.stubEnv('ANTHROPIC_API_KEY', 'must-not-use')
  vi.stubEnv('OPENAI_API_KEY', 'must-not-use')
  vi.stubEnv('ANALYSIS_ENSEMBLE', 'true')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it.each(['AI_NO_TRAINING_CONFIRMED', 'OPENROUTER_SAFETY_RETENTION_ACCEPTED', 'OPENROUTER_PRODUCTION_MODEL', 'OPENROUTER_API_KEY', 'AI_SAMPLE_ONLY'])('%s が未設定なら開発環境でも送らない', async key => {
  vi.stubEnv(key, '')
  expect((await runKosekiAnalysis(input)).success).toBe(false)
  expect((await runOpenRouterProduction(input)).success).toBe(false)
  expect((await runOpenRouterEventDraft(input, { part: 0, page: 1, tile: -1 })).success).toBe(false)
  expect((await runOpenRouterLayoutDraft(input, { part: 0, page: 1, tile: -1 })).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
it('見本制限は本番設定が存在しても解除しない', async () => {
  vi.stubEnv('AI_SAMPLE_ONLY', 'true')
  expect((await runKosekiAnalysis(input)).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
it('未確認モデルと再解析の別モデル指定は送信前に停止する', async () => {
  expect((await runKosekiAnalysis(input, { provider: 'openai' })).success).toBe(false)
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'google/other')
  expect((await runKosekiAnalysis(input)).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
it('確認済みの本番経路だけへ一度送信し、照合を開始しない', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"people":[],"families":[],"registries":[]}' } }] }) })
  expect((await runKosekiAnalysis(input, undefined, true)).success).toBe(true)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions')
  const body = JSON.parse(fetchMock.mock.calls[0][1].body)
  expect(body.model).toBe('google/gemini-4-carbon')
  expect(body.provider).toMatchObject({ only: ['google-vertex'], allow_fallbacks: false, require_parameters: true, data_collection: 'deny', zdr: true })
  expect(body.plugins).toEqual([{ id: 'file-parser', pdf: { engine: 'native' } }])
  expect(body.messages[1].content[1].file.file_data).toBe(`data:application/pdf;base64,${input.parts[0].base64Data}`)
  expect(body).not.toHaveProperty('reasoning')
})
it.each([[503, 'UNAVAILABLE'], [402, 'BILLING_ERROR'], [401, 'AUTH_ERROR'], [403, 'AUTH_ERROR']] as const)('HTTP %iでも無料キーや他社へ逃がさず、本文を読まずに分類する', async (status, category) => {
  const readBody = vi.fn()
  fetchMock.mockResolvedValue({ ok: false, status, json: readBody })
  expect(await runKosekiAnalysis(input)).toEqual({ success: false, error: `戸籍の解析に失敗しました: ${category}` })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(readBody).not.toHaveBeenCalled()
})
it('分割指定でも原本の見本限定・学習不使用の確認を迂回しない', async () => {
  const segment = { part: 0, page: 1, tile: 0 }
  vi.stubEnv('AI_SAMPLE_ONLY', 'true')
  expect((await runKosekiAnalysis(input, undefined, true, segment)).success).toBe(false)
  vi.stubEnv('AI_SAMPLE_ONLY', 'false')
  vi.stubEnv('AI_NO_TRAINING_CONFIRMED', 'false')
  expect((await runKosekiAnalysis(input, undefined, true, segment)).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
