// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runKosekiAnalysis } from './index'
import { runOpenRouterSample } from './openrouterSample'
const input = { parts: [{ mimeType: 'application/pdf', base64Data: readFileSync('e2e/live/fixtures/koseki-sample/a_zenbu_jiko.pdf').toString('base64') }] }
const fetchMock = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  vi.stubEnv('AI_SAMPLE_ONLY', 'true')
  vi.stubEnv('OPENROUTER_SAMPLE_MODEL', 'google/gemini-4-carbon')
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
it('同梱見本以外・見本限定を外した環境では送信しない', async () => {
  expect((await runOpenRouterSample({ parts: [{ ...input.parts[0], base64Data: 'private' }] })).success).toBe(false)
  vi.stubEnv('AI_SAMPLE_ONLY', 'false')
  expect((await runOpenRouterSample(input)).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
it('任意モデルへの送信を許可しない', async () => {
  vi.stubEnv('OPENROUTER_SAMPLE_MODEL', 'unknown')
  expect((await runOpenRouterSample(input)).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
it('PDFは指定モデル・Google・ネイティブ処理だけへ送る', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"registries":[],"people":[],"families":[]}' } }] }) })
  expect((await runKosekiAnalysis(input, { provider: 'openai', model: 'other' }, true)).success).toBe(true)
  const body = JSON.parse(fetchMock.mock.calls[0][1].body)
  expect(body.model).toBe('google/gemini-4-carbon')
  expect(body.provider).toMatchObject({ only: ['google-vertex'], allow_fallbacks: false, require_parameters: true, data_collection: 'deny', zdr: true })
  expect(body.plugins).toEqual([{ id: 'file-parser', pdf: { engine: 'native' } }])
  expect(body.messages[1].content[1].file.file_data).toBe(`data:application/pdf;base64,${input.parts[0].base64Data}`)
  expect(body).not.toHaveProperty('reasoning')
})
it('回答上限では閉じたJSONでも不採用とし再試行しない', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: '{"registries":[],"people":[],"families":[]}' } }] }) })
  expect(await runKosekiAnalysis(input)).toEqual({ success: false, error: '見本の解析に失敗しました: MAX_TOKENS' })
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
it('HTTPエラー本文と壊れたJSONを利用者へ漏らさない', async () => {
  const body = vi.fn()
  fetchMock.mockResolvedValue({ ok: false, status: 429, json: body })
  expect(await runOpenRouterSample(input)).toEqual({ success: false, error: '見本の解析に失敗しました: RATE_LIMIT' })
  expect(body).not.toHaveBeenCalled()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '機微な本文' } }] }) })
  expect(JSON.stringify(await runOpenRouterSample(input))).not.toContain('機微な本文')
})
