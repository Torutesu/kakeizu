// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { reviewInput, reviewPage } from './fieldReview'
import { runOpenRouterFieldReview } from './openrouterSample'
const fetchMock=vi.fn()
beforeEach(()=>{vi.stubGlobal('fetch',fetchMock);fetchMock.mockReset();for(const [k,v]of Object.entries({AI_SAMPLE_ONLY:'false',AI_NO_TRAINING_CONFIRMED:'true',OPENROUTER_SAFETY_RETENTION_ACCEPTED:'true',OPENROUTER_PRODUCTION_MODEL:'google/gemini-4-carbon',OPENROUTER_API_KEY:'fake'}))vi.stubEnv(k,v)})
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()})
const input={parts:[{mimeType:'image/png',base64Data:'fake'}]}
it.each(['AI_SAMPLE_ONLY','AI_NO_TRAINING_CONFIRMED','OPENROUTER_SAFETY_RETENTION_ACCEPTED','OPENROUTER_PRODUCTION_MODEL','OPENROUTER_API_KEY'])('%sが未確認なら再確認でも送らない',async key=>{vi.stubEnv(key,'');expect((await runOpenRouterFieldReview(input,'birth_date')).success).toBe(false);expect(fetchMock).not.toHaveBeenCalled()})
it('固定経路で指定項目だけを要求し、根拠のない回答を保留する',async()=>{
 fetchMock.mockResolvedValue({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({candidates:[{subject:'甲野太郎',value:'昭和二年',quote:'',uncertain:false}],note:''})}}]})})
 const result=await runOpenRouterFieldReview(input,'birth_date');expect(result.success&&result.result.candidates[0].uncertain).toBe(true)
 const body=JSON.parse(fetchMock.mock.calls[0][1].body)
 expect(body.model).toBe('google/gemini-4-carbon');expect(body.provider).toMatchObject({only:['google-vertex'],allow_fallbacks:false,data_collection:'deny',zdr:true})
 expect(body).not.toHaveProperty('reasoning');expect(body.messages[1].content[0].text).toBe('確認する項目: 生年月日');expect(fetchMock).toHaveBeenCalledOnce()
})
it('料金エラー本文を読まず再試行しない',async()=>{const json=vi.fn();fetchMock.mockResolvedValue({ok:false,status:402,json});expect(await runOpenRouterFieldReview(input,'name')).toEqual({success:false,error:'BILLING_ERROR'});expect(fetchMock).toHaveBeenCalledOnce();expect(json).not.toHaveBeenCalled()})
it('正立ページの指定範囲に周辺を付けて切り出し、他ページ指定を拒否する',async()=>{
 const bytes=await sharp({create:{width:1000,height:800,channels:3,background:'#fff'}}).png().toBuffer()
 const page=await reviewPage({mimeType:'image/png',base64Data:bytes.toString('base64')},1)
 const result=await reviewInput(page,{x:0.2,y:0.2,width:0.3,height:0.4})
 const meta=await sharp(Buffer.from(result.parts[1].base64Data,'base64')).metadata()
 expect(meta.width).toBe(350);expect(meta.height).toBe(361)
 await expect(reviewPage({mimeType:'image/png',base64Data:bytes.toString('base64')},2)).rejects.toThrow('INVALID_PAGE')
})
