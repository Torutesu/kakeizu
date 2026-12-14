// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runAnalysisStep } from './step'
import { runKosekiAnalysis } from './index'
import { planSegments, planPageRecovery, planRuledRecovery, type SegmentProgress } from './segments'
import { analysisErrorCategory } from './errorCategory'
import { canStartTwoReadings } from './parallelBudget'
vi.mock('./index', () => ({ runKosekiAnalysis: vi.fn() }))
vi.mock('./segments', () => ({ planSegments: vi.fn(), planPageRecovery: vi.fn(), planRuledRecovery: vi.fn() }))
vi.mock('./parallelBudget', () => ({ canStartTwoReadings: vi.fn() }))
const empty = { people: [], families: [] }
const input = { parts: [] }
const a = { part: 0, page: 1, tile: 0 }, b = { part: 0, page: 1, tile: 1 }
const initial: SegmentProgress = { remaining: [a,b], failed: [], completed: 0, total: 2 }
beforeEach(() => { vi.clearAllMocks(); vi.mocked(canStartTwoReadings).mockResolvedValue(true); vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'fixed') })
afterEach(() => vi.unstubAllEnvs())
const wholeProgress = (): SegmentProgress => ({ factsMode: true, parallelWholePages: true,
  remaining: [1, 2, 3].map(page => ({ part: 0, page, tile: -1 })), failed: [], completed: 0, total: 3 })
it('新規の時間切れだけを罫線で再計画し、成功した相方を読み直さない', async () => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', '')
  const first = { part: 0, page: 1, tile: -1 }, second = { ...first, page: 2 }
  vi.mocked(runKosekiAnalysis).mockResolvedValueOnce({ success: false, error: 'TIMEOUT' })
    .mockResolvedValue({ success: true, data: empty, provider: 'openrouter', model: 'fixed', usage: null })
  const step = await runAnalysisStep(input, empty, { factsMode: true, parallelWholePages: true, ruledRecovery: true, remaining: [first, second], failed: [], completed: 0, total: 2 }, ['f'])
  expect(step.progress).toMatchObject({ completed: 1, total: 2, remaining: [{ ...first, layout: 'plan-ruled' }] })
  expect(planRuledRecovery).not.toHaveBeenCalled()
  vi.mocked(planRuledRecovery).mockResolvedValue([{ ...first, layout: 'ruled' }])
  const planned = await runAnalysisStep(input, step.data!, step.progress!, ['f'])
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(2)
  expect(planned.progress).toMatchObject({ completed: 1, total: 2, remaining: [{ ...first, layout: 'ruled' }] })
  const done = await runAnalysisStep(input, planned.data!, planned.progress!, ['f'])
  expect(done.progress).toMatchObject({ completed: 2, total: 2, remaining: [], ruledRecovery: true })
  expect(vi.mocked(runKosekiAnalysis).mock.calls.map(c => c[3])).toEqual([first, second, { ...first, layout: 'ruled' }])
})
it('罫線再読取も時間切れなら従来の4領域へ移り、罫線を再試行しない', async () => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', '')
  const segment = { part: 0, page: 1, tile: -1, layout: 'ruled' as const }
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'TIMEOUT' })
  const step = await runAnalysisStep(input, empty, { factsMode: true, ruledRecovery: true, remaining: [segment], failed: [], completed: 0, total: 1 }, ['f'])
  expect(step.progress).toMatchObject({ total: 4, remaining: [0, 1, 2, 3].map(tile => ({ part: 0, page: 1, tile })) })
  const next = await runAnalysisStep(input, step.data!, step.progress!, ['f'])
  expect(next.progress?.failed).toEqual([{ part: 0, page: 1, tile: 0 }])
  expect(next.progress?.total).toBe(4)
  expect(planRuledRecovery).not.toHaveBeenCalled()
})
it('罫線を使えない計画は4領域に置換し、既存の失敗と完了数を保つ', async () => {
  const segment = { part: 0, page: 2, tile: -1, layout: 'plan-ruled' as const }
  const tiles = [0, 1, 2, 3].map(tile => ({ part: 0, page: 2, tile }))
  vi.mocked(planRuledRecovery).mockResolvedValue(tiles)
  const result = await runAnalysisStep(input, empty, { factsMode: true, ruledRecovery: true, remaining: [segment], failed: [a], completed: 2, total: 4 }, ['f'])
  expect(result.progress).toMatchObject({ remaining: tiles, failed: [a], completed: 2, total: 7 })
  expect(runKosekiAnalysis).not.toHaveBeenCalled()
})
it('新規の全ページは2つ同時に開始し、完了順によらず元のページ順に保存する', async () => {
  const person = (id: string) => ({ id, name: { surname: '見本', given_name: id }, sex: null, generation: null, birth: { date: null, original_date: null, place: null }, death: { date: null, original_date: null, place: null } })
  const success = (id: string) => ({ success: true as const, data: { people: [person(id)], families: [] }, provider: 'openrouter' as const, model: 'fixed', usage: null })
  let finish!: (result: ReturnType<typeof success>) => void
  vi.mocked(runKosekiAnalysis).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce(success('二')).mockResolvedValueOnce(success('三'))
  const progress = wholeProgress()
  const running = runAnalysisStep(input, empty, progress, ['f'])
  await vi.waitFor(() => expect(runKosekiAnalysis).toHaveBeenCalledTimes(2))
  finish(success('一'))
  const result = await running
  expect(result.data?.people.map(p => p.id)).toEqual(['一', '二'])
  expect(result.data?.people.map(p => p.source_pages)).toEqual([[{ fileId: 'f', page: 1 }], [{ fileId: 'f', page: 2 }]])
  expect(result.progress).toMatchObject({ completed: 2, total: 3, remaining: [progress.remaining[2]], parallelWholePages: true })
  const last = await runAnalysisStep(input, result.data!, result.progress!, ['f'])
  await runAnalysisStep(input, last.data!, last.progress!, ['f'])
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(3)
  expect(last.progress).toMatchObject({ completed: 3, remaining: [], parallelWholePages: true })
})
it('残枠が不足すると同じ計画を1ページずつ進め、成功分を残す', async () => {
  vi.mocked(canStartTwoReadings).mockResolvedValue(false)
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: true, data: empty, provider: 'openrouter', model: 'fixed', usage: null })
  const result = await runAnalysisStep(input, empty, wholeProgress(), ['f'])
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(1)
  expect(result.progress).toMatchObject({ completed: 1, total: 3, parallelWholePages: true })
  expect(result.progress?.remaining.map(p => p.page)).toEqual([2, 3])
  expect(result.continue).toBe(true)
})
it.each([1, 2])('全ページの並行中に%iページが時間切れでも各ページを一度だけ分割する', async count => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', '')
  vi.mocked(runKosekiAnalysis).mockResolvedValueOnce({ success: false, error: 'TIMEOUT' })
    .mockResolvedValueOnce(count === 2 ? { success: false, error: 'MAX_TOKENS' } : { success: true, data: empty, provider: 'openrouter', model: 'fixed', usage: null })
  const progress = wholeProgress()
  const result = await runAnalysisStep(input, empty, progress, ['f'])
  expect(result.progress).toMatchObject({ completed: 2 - count, total: 3 + 3 * count, failed: [] })
  expect(result.progress?.remaining).toEqual([progress.remaining[2], ...progress.remaining.slice(0, count).flatMap(p => [0, 1, 2, 3].map(tile => ({ ...p, tile })))])
  expect(result.continue).toBe(true)
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(2)
})
it.each(['AUTH_ERROR', 'BILLING_ERROR'])('全ページの並行中の%sでは後続を開始せず、失敗位置を保持する', async error => {
  vi.mocked(runKosekiAnalysis).mockResolvedValueOnce({ success: true, data: empty, provider: 'openrouter', model: 'fixed', usage: null })
    .mockResolvedValueOnce({ success: false, error })
  const progress = wholeProgress()
  const result = await runAnalysisStep(input, empty, progress, ['f'])
  expect(result.progress).toMatchObject({ completed: 1, total: 3, failed: [progress.remaining[1]], remaining: [progress.remaining[2]] })
  expect(result.continue).toBe(false)
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(2)
})
it('旧ジョブは複数ページが残っていても並行に切り替えない', async () => {
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: true, data: empty, provider: 'openrouter', model: 'fixed', usage: null })
  const progress = wholeProgress()
  delete progress.parallelWholePages
  const result = await runAnalysisStep(input, empty, progress, ['f'])
  expect(result.progress?.completed).toBe(1)
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(1)
})
it('最初にページ計画だけ保存し、家系図全体の解析を開始しない', async () => {
  vi.mocked(planSegments).mockResolvedValue({ ...initial, factsMode: true })
  const first = await runAnalysisStep(input, null, null, ['f'])
  expect(first).toMatchObject({ continue: true, progress: { factsMode: true } })
  expect(planSegments).toHaveBeenCalledWith(input, true)
  expect(runKosekiAnalysis).not.toHaveBeenCalled()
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
  const result = await runAnalysisStep(input, null, initial, ['f'])
  expect(result.continue).toBeUndefined()
  expect(planSegments).not.toHaveBeenCalled()
})
it.each([401, 402, 403])('HTTP %iでは成功分と未処理の位置を保ち、次のページ・領域を送らない', async status => {
  const previous = { people: [{ id: 'saved', name: { surname: '見本', given_name: '太郎' }, sex: null, generation: null, birth: { date: null, original_date: null, place: null }, death: { date: null, original_date: null, place: null } }], families: [] }
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: analysisErrorCategory(new Error(`HTTP ${status}`)) })
  for (const tile of [-1, 0]) {
    const progress = { ...initial, factsMode: true, completed: 2, total: 4, remaining: [{ ...a, tile }, b] }
    const result = await runAnalysisStep(input, previous, progress, ['f'])
    expect(result.data).toBe(previous)
    expect(result.progress).toBe(progress)
    expect(result.continue).toBeUndefined()
    expect(result.error).toContain('停止')
  }
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(2)
  expect(planPageRecovery).not.toHaveBeenCalled()
})
it('時間切れの全ページを4領域に分け、成功ページは読み直さない', async () => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', 'true')
  const whole = { part: 0, page: 2, tile: -1 }
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'TIMEOUT' })
  const result = await runAnalysisStep(input, empty, { factsMode: true, remaining: [whole], failed: [], completed: 1, total: 2 }, ['f'])
  expect(result.continue).toBe(true)
  expect(result.progress).toMatchObject({ completed: 1, total: 2, failed: [], remaining: [], recovery:whole })
  expect(planPageRecovery).not.toHaveBeenCalled()
  const tiles=[0,1,2,3].map(tile=>({...whole,tile,layout:'columns' as const}))
  vi.mocked(planPageRecovery).mockResolvedValue(tiles)
  const planned=await runAnalysisStep(input,result.data!,result.progress!,['f'])
  expect(planned.progress).toMatchObject({completed:1,total:5,remaining:tiles})
  expect(planned.progress?.recovery).toBeUndefined()
  expect(runKosekiAnalysis).toHaveBeenCalledTimes(1)
  expect(result.error).toBeUndefined()
})
it('既定の四隅分割では余分な計画リクエストを増やさない', async () => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', '')
  const whole = { part: 0, page: 1, tile: -1 }
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'TIMEOUT' })
  const result = await runAnalysisStep(input, empty, { factsMode: true, remaining: [whole], failed: [], completed: 0, total: 1 }, ['f'])
  expect(result.progress).toMatchObject({remaining:[0,1,2,3].map(tile=>({...whole,tile})),total:4})
  expect(result.progress?.recovery).toBeUndefined()
  expect(planPageRecovery).not.toHaveBeenCalled()
})
it('分割後の失敗は再分割せず保留し、料金制限でも分割しない', async () => {
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'TIMEOUT' })
  const result = await runAnalysisStep(input, empty, { ...initial, factsMode: true, remaining: [a], total: 1 }, ['f'])
  expect(result.continue).toBe(false)
  expect(result.progress?.failed).toEqual([a])
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: false, error: 'RATE_LIMIT' })
  const denied = await runAnalysisStep(input, empty, { factsMode: true, remaining: [{...a,tile:-1}], failed: [], completed: 0, total: 1 }, ['f'])
  expect(denied.continue).toBeUndefined()
  expect(denied.progress?.total).toBe(1)
})

it('縦分割は2領域だけ同時に開始し、片方の失敗でも成功と残りを保存する', async () => {
 const segments=[0,1,2,3].map(tile=>({part:0,page:1,tile,layout:'columns' as const}))
 let resolveFirst!:(result:Awaited<ReturnType<typeof runKosekiAnalysis>>)=>void
 vi.mocked(runKosekiAnalysis).mockImplementationOnce(()=>new Promise(resolve=>{resolveFirst=resolve}))
   .mockResolvedValueOnce({success:false,error:'TIMEOUT'})
 const running=runAnalysisStep(input,empty,{factsMode:true,remaining:segments,failed:[],completed:0,total:4},['f'])
 await vi.waitFor(() => expect(runKosekiAnalysis).toHaveBeenCalledTimes(2))
 resolveFirst({success:true,data:{people:[],families:[]},provider:'openrouter',model:'fixed',usage:null})
 const result=await running
 expect(result.progress).toMatchObject({remaining:segments.slice(2),failed:[segments[1]],completed:1,total:4})
 expect(result.continue).toBe(true)
})

it.each(['RATE_LIMIT', 'BILLING_ERROR', 'AUTH_ERROR'])('並行中の%sでも成功した領域を残し、後続を自動送信しない', async error => {
 const segments=[0,1,2,3].map(tile=>({part:0,page:1,tile,layout:'columns' as const}))
 vi.mocked(runKosekiAnalysis).mockResolvedValueOnce({success:true,data:empty,provider:'openrouter',model:'fixed',usage:null})
   .mockResolvedValueOnce({success:false,error})
 const result=await runAnalysisStep(input,empty,{factsMode:true,remaining:segments,failed:[],completed:0,total:4},['f'])
 expect(result.progress).toMatchObject({remaining:segments.slice(2),failed:[segments[1]],completed:1})
 expect(result.continue).toBe(false)
 expect(runKosekiAnalysis).toHaveBeenCalledTimes(2)
 // 止めた理由（料金・認証・利用上限）を、件数だけの文に置き換えずに案内する
 expect(result.error).not.toMatch(/領域を読み取れませんでした/)
})

it('並行の完了順が逆でも既存人物と両方の出典を保持し、成功領域を再送しない', async () => {
 const person=(id:string)=>({id,name:{surname:'見本',given_name:id},sex:null,generation:null,birth:{date:null,original_date:null,place:null},death:{date:null,original_date:null,place:null}})
 const success=(id:string)=>({success:true as const,data:{people:[person(id)],families:[]},provider:'openrouter' as const,model:'fixed',usage:null})
 const segments=[0,1].map(tile=>({part:0,page:1,tile,layout:'columns' as const}))
 let finish!:(result:ReturnType<typeof success>)=>void
 vi.mocked(runKosekiAnalysis).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
   .mockResolvedValueOnce(success('second'))
 const running=runAnalysisStep(input,{people:[person('existing')],families:[]},{factsMode:true,remaining:segments,failed:[],completed:0,total:2},['f'])
 await vi.waitFor(() => expect(runKosekiAnalysis).toHaveBeenCalledTimes(2))
 finish(success('first'))
 const result=await running
 expect(result.data?.people.map(p=>p.id)).toEqual(['existing','first','second'])
 expect(result.data?.people.slice(1).map(p=>p.source_pages)).toEqual([[{fileId:'f',page:1}],[{fileId:'f',page:1}]])
 expect(result.progress).toMatchObject({completed:2,remaining:[],failed:[]})
 await runAnalysisStep(input,result.data!,result.progress!,['f'])
 expect(runKosekiAnalysis).toHaveBeenCalledTimes(2)
})

it('新規の原本を再取得せず、残枠不足なら最初の1ページだけ読んで保存に渡す', async () => {
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'google/gemini-4-carbon')
  vi.mocked(planSegments).mockResolvedValue(wholeProgress())
  vi.mocked(canStartTwoReadings).mockResolvedValue(false)
  vi.mocked(runKosekiAnalysis).mockResolvedValue({ success: true, data: empty, provider: 'openrouter', model: 'fixed', usage: null })
  const step = await runAnalysisStep(input, null, null, ['f'], undefined, performance.now() + 10000)
  expect(planSegments).toHaveBeenCalledOnce()
  expect(runKosekiAnalysis).toHaveBeenCalledOnce()
  expect(runKosekiAnalysis).toHaveBeenCalledWith(input, undefined, true, wholeProgress().remaining[0], true)
  expect(step.progress).toMatchObject({ completed: 1, remaining: wholeProgress().remaining.slice(1) })
})
it('原本取得や計画が遅いときはAIを開始せず、保存した計画から再開する', async () => {
  vi.stubEnv('OPENROUTER_PRODUCTION_MODEL', 'google/gemini-4-carbon')
  vi.mocked(planSegments).mockResolvedValue(wholeProgress())
  const step = await runAnalysisStep(input, null, null, ['f'], undefined, performance.now() - 1)
  expect(step.progress).toEqual(wholeProgress())
  expect(step.continue).toBe(true)
  expect(runKosekiAnalysis).not.toHaveBeenCalled()
})
