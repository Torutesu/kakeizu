// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { canStartTwoReadings } from './parallelBudget'
const fetchMock = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'google/gemini-4-carbon')
  vi.stubEnv('OPENROUTER_API_KEY', 'fake')
  fetchMock.mockReset()
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
it.each([2.799, 0, -1, null, undefined, '3', Infinity])('残枠が不足・不明なら順次処理する: %s', async remaining => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { limit_remaining: remaining } }) })
  expect(await canStartTwoReadings()).toBe(false)
})
it('2呼出し分の余裕を確認できたときだけ並行化し、戸籍は送らない', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { limit_remaining: 2.8 } }) })
  expect(await canStartTwoReadings()).toBe(true)
  expect(fetchMock).toHaveBeenCalledWith('https://openrouter.ai/api/v1/key', expect.objectContaining({ cache: 'no-store' }))
  expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('body')
})
it('残枠取得のHTTPエラー・通信失敗・不正応答では新たな解析エラーにしない', async () => {
  fetchMock.mockResolvedValueOnce({ ok: false }).mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({ ok: true, json: async () => { throw Error('invalid') } })
  for (let i = 0; i < 3; i++) expect(await canStartTwoReadings()).toBe(false)
})
it('別モデルや鍵未設定の経路では残枠の確認もしない', async () => {
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'other')
  expect(await canStartTwoReadings()).toBe(false)
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'google/gemini-4-carbon')
  vi.stubEnv('OPENROUTER_API_KEY', '')
  expect(await canStartTwoReadings()).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
