// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runAnalysisStep } from './step'
import { runKosekiAnalysis } from './index'
import { planSegments, type SegmentProgress } from './segments'
vi.mock('./index', () => ({ runKosekiAnalysis: vi.fn() }))
vi.mock('./segments', () => ({ planSegments: vi.fn() }))
const empty = { people: [], families: [] }
const input = { parts: [] }
const a = { part: 0, page: 1, tile: 0 }, b = { part: 0, page: 1, tile: 1 }
const initial: SegmentProgress = { remaining: [a,b], failed: [], completed: 0, total: 2 }
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'fixed') })
afterEach(() => vi.unstubAllEnvs())
it('時間切れの直後には重いPDF展開をせず、次回に計画する', async () => {
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'TIMEOUT' })
  const first = await runAnalysisStep(input, null, null, ['f'])
  expect(first).toMatchObject({ continue: true, progress: { planning: true } })
  expect(planSegments).not.toHaveBeenCalled()
  vi.mocked(planSegments).mockResolvedValue(initial)
  expect(await runAnalysisStep(input, first.data!, first.progress!, ['f'])).toMatchObject({ continue: true, progress: initial })
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(1)
})
it('途中の失敗を残して次の領域を読み、再開時は失敗領域だけを再送する', async () => {
  vi.mocked(runKosekiAnalysis).mockResolvedValueOnce({ success: false, error: 'TIMEOUT' })
    .mockResolvedValue({ success: true, data: { people: [{ id: 'p', name: { surname: '確認', given_name: '太郎' }, sex: 'male', generation: null, birth: { original_date: null, date: null, place: null }, death: { original_date: null, date: null, place: null } }], families: [] }, provider: 'openrouter', model: 'fixed', usage: null })
  const first = await runAnalysisStep(input, empty, initial, ['f'])
  expect(first).toMatchObject({ continue: true, progress: { failed: [a], remaining: [b] } })
  const second = await runAnalysisStep(input, first.data!, first.progress!, ['f'])
  expect(second.continue).toBe(false)
  expect(second.error).toContain('1領域')
  expect(second.data?.people).toHaveLength(1)
  expect(second.data?.people[0].source_pages).toEqual([{ fileId: 'f', page: 1 }])
  const third = await runAnalysisStep(input, second.data!, second.progress!, ['f'])
  expect(third.error).toBeUndefined()
  expect(third.data?.people).toHaveLength(1)
  expect(third.progress).toMatchObject({ remaining: [], failed: [], completed: 2 })
  expect(vi.mocked(runKosekiAnalysis).mock.calls.map(call => call[3])).toEqual([a,b,a])
})
it('学習不使用の未確認や料金制限では領域解析を開始しない', async () => {
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'POLICY_DENIED' })
  const result = await runAnalysisStep(input, null, null, ['f'])
  expect(result.continue).toBeUndefined()
  expect(planSegments).not.toHaveBeenCalled()
})
