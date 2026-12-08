// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const m=vi.hoisted(()=>({create:vi.fn(),rate:vi.fn(),page:vi.fn(),input:vi.fn(),review:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:m.create}))
vi.mock('@/lib/security/rateLimit',()=>({checkAnalysisRateLimit:m.rate}))
vi.mock('@/lib/analysis/fieldReview',()=>({reviewPage:m.page,reviewInput:m.input}))
vi.mock('@/lib/analysis/openrouterSample',()=>({runOpenRouterFieldReview:m.review}))
import { GET, POST } from './route'
const ids={projectId:'11111111-1111-4111-8111-111111111111',fileId:'22222222-2222-4222-8222-222222222222',page:1}
const body={...ids,field:'birth_date',region:{x:0.2,y:0.2,width:0.5,height:0.5}}
let auth=true,edit=true,retention=true,file=true,download:ReturnType<typeof vi.fn>,eq:ReturnType<typeof vi.fn>
beforeEach(()=>{
 vi.clearAllMocks();auth=edit=retention=file=true
 download=vi.fn(async()=>({data:new Blob(['%PDF-1.7xxxxxxxx'])}));eq=vi.fn()
 const q={select:()=>q,eq:(...args:unknown[])=>{eq(...args);return q},maybeSingle:async()=>({data:file?{storage_path:'private/sample.pdf',mime_type:'application/pdf',file_size:16}:null})}
 m.create.mockResolvedValue({auth:{getUser:async()=>({data:{user:auth?{id:'u'}:null}})},rpc:async(name:string)=>({data:name==='can_edit_project'?edit:retention}),from:()=>q,storage:{from:()=>({download})}})
 m.rate.mockResolvedValue({allowed:true});m.page.mockResolvedValue(Buffer.from('png'));m.input.mockResolvedValue({parts:[]});m.review.mockResolvedValue({success:true,result:{candidates:[],note:''}})
})
const post=(value:unknown=body)=>POST(new NextRequest('http://localhost/api/review-koseki-field',{method:'POST',body:JSON.stringify(value)}))
it.each(['auth','edit','retention','file'])('%sを通らなければ原本取得もAI送信もしない',async key=>{
 if(key==='auth')auth=false;if(key==='edit')edit=false;if(key==='retention')retention=false;if(key==='file')file=false
 expect((await post()).status).toBe(key==='auth'?401:key==='file'?404:403);expect(download).not.toHaveBeenCalled();expect(m.review).not.toHaveBeenCalled()
})
it('範囲・ページの不正値を外部送信前に拒否する',async()=>{
 expect((await post({...body,page:0})).status).toBe(400)
 expect((await post({...body,region:{x:0.9,y:0,width:0.5,height:1}})).status).toBe(400)
 expect((await post({...body,region:{x:0,y:0,width:1,height:1}})).status).toBe(400)
 expect(m.create).not.toHaveBeenCalled()
})
it('案件を絞って原本を取得し、プレビューだけではAIに送らない',async()=>{
 const r=await GET(new NextRequest('http://localhost/api/review-koseki-field?'+new URLSearchParams({...ids,page:'1'})))
 expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toContain('no-store');expect(eq).toHaveBeenCalledWith('project_id',ids.projectId);expect(m.review).not.toHaveBeenCalled()
})
it('制限を確認できない場合も拒否し、例外の本文を返さない',async()=>{m.rate.mockRejectedValue(Error('SECRET'));const r=await post();expect(r.status).toBe(503);expect(await r.text()).not.toContain('SECRET');expect(download).not.toHaveBeenCalled()})
it('料金エラーでは候補や原本を変更せず停止する',async()=>{m.review.mockResolvedValue({success:false,error:'BILLING_ERROR'});expect((await post()).status).toBe(422);expect(m.review).toHaveBeenCalledOnce()})
it('送信された現在値をAIに渡さず、出典を付けた候補だけ返す',async()=>{
 const r=await post({...body,currentValue:'誘導する値'}),json=await r.json()
 expect(json.evidence).toMatchObject({fileId:ids.fileId,page:1,region:body.region,field:'birth_date',kind:'review',uncertain:true})
 expect(m.review).toHaveBeenCalledWith({parts:[]},'birth_date')
})
