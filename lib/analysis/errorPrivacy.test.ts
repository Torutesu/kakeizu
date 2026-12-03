// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ primary: vi.fn(), secondary: vi.fn() }))
vi.mock('./providers/gemini', () => ({ geminiProvider: { analyze: mocks.primary } }))
vi.mock('./providers/anthropic', () => ({ anthropicProvider: { analyze: mocks.secondary } }))
vi.mock('./providers/openai', () => ({ openaiProvider: { analyze: mocks.secondary } }))
import { runKosekiAnalysis } from './index'

const secret = '架空の機微情報_甲野家の本籍_漏出検査'
beforeEach(() => {
  vi.stubEnv('AI_SAMPLE_ONLY', '')
  vi.stubEnv('AI_NO_TRAINING_CONFIRMED', 'true')
  vi.stubEnv('GEMINI_API_KEY', 'test-key')
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key')
  vi.stubEnv('OPENAI_API_KEY', '')
  vi.stubEnv('ANALYSIS_PROVIDER', 'gemini')
  vi.stubEnv('ANALYSIS_ENSEMBLE', '')
  mocks.primary.mockReset()
  mocks.secondary.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('AI例外に含まれる入力を残さない', () => {
  it('全候補が失敗してもログ・戻り値に例外本文を含めない', async () => {
    mocks.primary.mockRejectedValue(new Error(`429 ${secret}`))
    mocks.secondary.mockRejectedValue(new Error(secret))
    const result = await runKosekiAnalysis({ parts: [] })
    expect(JSON.stringify([result, vi.mocked(console.warn).mock.calls])).not.toContain(secret)
    expect(result.success).toBe(false)
    if (!result.success) expect(result.error).toContain('RATE_LIMIT')
  })
  it('照合だけが失敗しても本文をログに残さず主結果を返す', async () => {
    vi.stubEnv('ANALYSIS_ENSEMBLE', 'true')
    mocks.primary.mockResolvedValue({ raw: { people: [], families: [], registries: [] }, usage: null })
    mocks.secondary.mockRejectedValue(new Error(secret))
    const result = await runKosekiAnalysis({ parts: [] })
    expect(mocks.secondary).toHaveBeenCalled()
    expect(result.success).toBe(true)
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(secret)
  })
})
