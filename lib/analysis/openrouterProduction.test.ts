// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runKosekiAnalysis } from './index'
import { runOpenRouterProduction, runOpenRouterEventDraft, runOpenRouterLayoutDraft } from './openrouterSample'
import sharp from 'sharp'
import { compactFacts } from './compactFacts'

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
it.each([true, false])('新しい人物欄計画だけ低思考を指定し、罫線の有無に応じた画像と指示を送る: %s', async ruled => {
  const bytes = await sharp(Buffer.from(`<svg width="900" height="600"><rect width="100%" height="100%" fill="white"/>${ruled ? '<path d="M0 380H900" stroke="black" stroke-width="3"/>' : ''}</svg>`)).png().toBuffer()
  const image = { parts: [{ mimeType: 'image/png', base64Data: bytes.toString('base64') }] }
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"people":[],"relations":[],"registry":null}' } }] }) })
  expect((await runOpenRouterProduction(image, { part: 0, page: 1, tile: -1, layout: 'identity-panel' }, true)).success).toBe(true)
  const body = JSON.parse(fetchMock.mock.calls[0][1].body)
  expect(body.reasoning).toEqual({ effort: 'low' })
  expect(body.max_tokens).toBe(32768)
  expect(body.provider).toMatchObject({ only: ['google-vertex'], allow_fallbacks: false, data_collection: 'deny', zdr: true })
  expect(body.messages[1].content.filter((c: { type: string }) => c.type === 'image_url')).toHaveLength(ruled ? 3 : 1)
  expect(body.messages[1].content[0].text.includes('2・3枚目')).toBe(ruled)
  expect(body.response_format.json_schema.name).toBe('koseki_facts')
})

it('人物欄計画はページ全体の記載抽出以外へ流用しない', async () => {
  expect((await runOpenRouterProduction(input, { part: 0, page: 1, tile: -1, layout: 'identity-panel' }, false)).success).toBe(false)
  expect((await runOpenRouterProduction(input, { part: 0, page: 1, tile: 0, layout: 'identity-panel' }, true)).success).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})
it('罫線回復を指定したページだけ画像を分け、人物・関係の形式を維持する', async () => {
  const bytes = await sharp(Buffer.from('<svg width="900" height="400"><rect width="900" height="400" fill="white"/><path d="M450 0V400" stroke="black" stroke-width="3"/></svg>')).png().toBuffer()
  const image = { parts: [{ mimeType: 'image/png', base64Data: bytes.toString('base64') }] }
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"people":[],"relations":[],"registry":null}' } }] }) })
  expect((await runOpenRouterProduction(image, { part: 0, page: 1, tile: -1 }, true)).success).toBe(true)
  expect((await runOpenRouterProduction(image, { part: 0, page: 1, tile: -1, layout: 'ruled' }, true)).success).toBe(true)
  const bodies = fetchMock.mock.calls.map(c => JSON.parse(c[1].body))
  expect(bodies.map(b => b.messages[1].content.filter((c: { type: string }) => c.type === 'image_url').length)).toEqual([1, 2])
  expect(bodies[1].response_format.json_schema.name).toBe('koseki_facts')
  expect(bodies[1].messages[0]).toEqual(bodies[0].messages[0])
  expect(bodies[1].provider).toEqual(bodies[0].provider)
  expect(bodies[1]).not.toHaveProperty('reasoning')
})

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

it('短い回答形式を指定した新計画だけで使い、保存結果は従来と同じにする', async () => {
  const image={parts:[{mimeType:'image/png',base64Data:(await sharp({create:{width:100,height:160,channels:3,background:'#fff'}}).png().toBuffer()).toString('base64')}]}
  const facts={people:[{ref:'p1',surname:'甲野',given_name:'太郎',sex:null,birth:'昭和二年十月六日',death:null,birth_place:null,death_place:null,relation_to_head:null,unreadable:[],notes:[]}],relations:[],registry:null}
  fetchMock.mockResolvedValue({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(compactFacts(facts))}}]})})
  const result=await runOpenRouterProduction(image,{part:0,page:1,tile:-1,layout:'identity-panel',format:'compact'},true)
  expect(result.success).toBe(true)
  if(result.success)expect(result.data.people[0]).toMatchObject({name:{surname:'甲野',given_name:'太郎'},birth:{date:'1927-10-06',original_date:facts.people[0].birth}})
  const body=JSON.parse(fetchMock.mock.calls[0][1].body)
  fetchMock.mockResolvedValue({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(facts)}}]})})
  const old=await runOpenRouterProduction(image,{part:0,page:1,tile:-1,layout:'identity-panel'},true)
  expect(old.success).toBe(true)
  if(result.success && old.success)expect(result.data).toEqual(old.data)
  expect(body.response_format.json_schema.name).toBe('koseki_compact')
  expect(body.reasoning).toEqual({effort:'low'})
  expect(body.max_tokens).toBe(32768)
  expect(body.provider).toMatchObject({only:['google-vertex'],allow_fallbacks:false,data_collection:'deny',zdr:true})
})
it('短い回答形式を旧形式・回復領域へ混ぜて送らない',async()=>{
  for(const segment of [{part:0,page:1,tile:0,format:'compact' as const},{part:0,page:1,tile:-1,format:'compact' as const}]){
    expect((await runOpenRouterProduction(input,segment,true)).success).toBe(false)
  }
  expect(fetchMock).not.toHaveBeenCalled()
})
it('短い回答形式でも必須情報が欠けた応答を成功扱いにしない',async()=>{
  const image={parts:[{mimeType:'image/png',base64Data:(await sharp({create:{width:100,height:160,channels:3,background:'#fff'}}).png().toBuffer()).toString('base64')}]}
  fetchMock.mockResolvedValue({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'{"people":[{"id":"p1"}],"relations":[],"registry":null}'}}]})})
  expect(await runOpenRouterProduction(image,{part:0,page:1,tile:-1,layout:'identity-panel',format:'compact'},true)).toEqual({success:false,error:'戸籍の解析に失敗しました: PROVIDER_ERROR'})
})
