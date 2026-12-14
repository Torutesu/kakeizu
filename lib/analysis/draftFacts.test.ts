// @vitest-environment node
import { expect, it } from 'vitest'
import { factsToDraft, type DraftFacts } from './draftFacts'
import { mergeFamilyTreeData } from '@/utils/mergeFamilyData'
import { processFamilyData, toFamilyTreeData } from '@/utils/familyDataProcessor'
const person = (ref:string, birth:string|null=null):DraftFacts['people'][number] => ({ref,surname:'確認',given_name:ref,sex:null,birth,death:null,birth_place:null,death_place:null,relation_to_head:null,unreadable:[],notes:[]})
const relation = (from:string,to:string,kind:DraftFacts['relations'][number]['kind'],uncertain=false):DraftFacts['relations'][number] => ({from,to,kind,uncertain,evidence:'原文の関係記載',marriage:null,divorce:null})
const facts = (people=[person('p1')],relations:DraftFacts['relations']=[]):DraftFacts => ({people,relations,registry:null})
it('同じページの完全に同じ人物記載を一人にし、両方の参照と根拠を保持する',()=>{
 const first={...person('a','明治二十二年七月一日'),given_name:'太郎',notes:['本文の記載']}
 const again={...first,ref:'b',notes:['氏名欄の記載']}
 const input=facts([first,again,person('wife'),person('child')],[{...relation('a','wife','spouse'),evidence:'婚姻の原文'}, {...relation('b','child','parent_child'),evidence:'親子の原文'}])
 const before=factsToDraft(input,'same-page',false),after=factsToDraft(input,'same-page')
 expect(after.people).toHaveLength(3)
 expect(after.people.map(p=>p.id)).toEqual([before.people[0].id,before.people[2].id,before.people[3].id])
 expect(after.people[0].extracted_evidence).toEqual(expect.arrayContaining(['婚姻の原文','親子の原文']))
 expect(after.people[0].extraction_notes).toEqual(expect.arrayContaining(['本文の記載','氏名欄の記載']))
 expect(after.families.every(f=>f.parents.includes(after.people[0].id))).toBe(true)
 expect(after.families.flatMap(f=>[...f.parents,...f.children])).not.toContain(before.people[1].id)
 expect(factsToDraft(input,'same-page')).toEqual(after)
})

it('生年月日が不完全・判読不能・属性が異なる人物記載は同じ名前でも畳まない',()=>{
 const a={...person('a','昭和五十年一月二日'),given_name:'太郎'}
 for(const override of [{birth:null},{birth:'昭和五十年'},{birth:'明治三年一月二日'},{birth:'昭和五十年一月三日'},{surname:''},{unreadable:['name'] as typeof a.unreadable},{relation_to_head:'長男'},{sex:'male' as const}]){
  const first={...a,...override},second={...a,ref:'b',...override}
  // 有効な完全日付なら片方の属性だけ変え、欠損・判読不能なら双方に同じ欠損を置く。
  const input=['relation_to_head','sex'].some(k=>k in override)||override.birth==='昭和五十年一月三日'?facts([a,second]):facts([first,second])
  expect(factsToDraft(input,'separate').people).toHaveLength(2)
 }
})

it('相互の親子・配偶者関係や親の異なる記載は完全一致でも別人として保留する',()=>{
 const a={...person('a','昭和五十年一月二日'),given_name:'太郎'},b={...a,ref:'b'}
 for(const relations of [[relation('a','b','parent_child')],[relation('a','b','spouse')],[relation('p1','a','parent_child'),relation('p2','b','parent_child')],[relation('p1','a','adoption'),relation('p2','b','adoption')],[relation('p1','a','parent_child'),relation('p1','b','adoption')]]){
  expect(factsToDraft(facts([a,b,person('p1'),person('p2')],relations),'conflict').people).toHaveLength(4)
 }
})
it('AIに西暦と世代を推論させず、原文から日付だけ変換する',()=>{
 const data=factsToDraft(facts([person('p1','昭和二年十月六日'),person('p2','明治三年五月一日'),person('p3','判読不能')]),'page1')
 expect(data.people.map(p=>p.birth.date)).toEqual(['1927-10-06',null,null])
 expect(data.people.every(p=>p.generation===null)).toBe(true)
 expect(data.people[2].birth.original_date).toBe('判読不能')
})
it('配偶者の子だからといって、もう一方の親を推定しない',()=>{
 const data=factsToDraft(facts([person('a'),person('b'),person('child')],[relation('a','b','spouse'),relation('a','child','parent_child')]),'page1')
 const child=data.people[2].id
 expect(data.families.find(f=>f.children.includes(child))?.parents).toEqual([data.people[0].id])
 expect(data.families.find(f=>f.parents.length===2)?.children).toEqual([])
})
it('明記された両親と婚姻を同じ家族に組み立て、婚姻日を変換する',()=>{
 const spouse={...relation('a','b','spouse'),marriage:'昭和六十年四月一日'}
 const data=factsToDraft(facts([person('a'),person('b'),person('child')],[spouse,relation('a','child','parent_child'),relation('b','child','parent_child')]),'page1')
 expect(data.families).toHaveLength(1)
 expect(data.families[0].marriage_date.date).toBe('1985-04-01')
 expect(data.families[0].children).toHaveLength(1)
})
it('不確かな関係と不明な参照は保留し、確定した線にしない',()=>{
 const data=factsToDraft(facts([person('a'),person('b')],[relation('a','b','spouse',true),relation('a','missing','parent_child')]),'page1')
 expect(data.families).toEqual([])
 expect(data.crossCheckIssues).toHaveLength(2)
 expect(data.people[0].extracted_evidence).toContain('原文の関係記載')
})
it('ページ間で同じp1が出ても別人をID一致で混ぜない',()=>{
 const a=factsToDraft(facts(),'page1'),b=factsToDraft(facts(),'page2')
 expect(a.people[0].id).not.toBe(b.people[0].id)
 expect(mergeFamilyTreeData(a,b).data.people).toHaveLength(2)
 expect(mergeFamilyTreeData(a,a).data.people).toHaveLength(1)
})
it('氏名と完全な生年月日が一致する一意の人物だけ統合し、同年別日は残す',()=>{
 const a=factsToDraft(facts([person('p1','昭和二年十月六日')]),'page1')
 const b=factsToDraft(facts([person('p1','昭和二年十月七日')]),'page2')
 const c=factsToDraft(facts([person('p1','昭和二年十月六日')]),'page3')
 expect(mergeFamilyTreeData(a,b).data.people).toHaveLength(2)
 expect(mergeFamilyTreeData(a,c).data.people).toHaveLength(1)
})
it('表示と保存を往復しても読み取り根拠を失わない',()=>{
 const data=factsToDraft(facts([person('a'),person('b')],[relation('a','b','spouse')]),'page1')
 const processed=processFamilyData(data)
 const saved=toFamilyTreeData(processed.persons,processed.families,data.crossCheckIssues)
 expect(saved.people[0].extraction_mode).toBe('facts')
 expect(saved.people[0].extracted_evidence).toEqual(data.people[0].extracted_evidence)
})

it('大字の日付を原文を変えずに西暦へ変換する',()=>{
 const data=factsToDraft(facts([person('p1','明治参拾五年五月拾日')]),'page1')
 expect(data.people[0].birth).toMatchObject({original_date:'明治参拾五年五月拾日',date:'1902-05-10'})
})

it('成立しない日付の原文を残し、確定値を空にして人の確認へ回す',()=>{
 const data=factsToDraft(facts([person('p1','昭和20年2月31日')]),'page1')
 expect(data.people[0].birth).toMatchObject({original_date:'昭和20年2月31日',date:null})
 expect(data.crossCheckIssues).toEqual(expect.arrayContaining([expect.objectContaining({code:'draft_pending',personIds:[data.people[0].id],message:expect.stringContaining('日付として成立しません')})]))
})

it('西暦と婚姻日の不正値も原文を保持して確認対象にする',()=>{
 const data=factsToDraft(facts([person('a','2025-02-29'),person('b')],[{...relation('a','b','spouse'),marriage:'昭和20年2月31日'}]),'page1')
 expect(data.people[0].birth).toMatchObject({original_date:'2025-02-29',date:null})
 expect(data.families[0].marriage_date).toMatchObject({original_date:'昭和20年2月31日',date:null})
 expect(data.crossCheckIssues?.filter(issue=>issue.code==='draft_pending')).toHaveLength(2)
})

it('判読不能と値が同時に返っても生没日・性別を確定せず、原文候補を保持する',()=>{
 const input={...person('a','昭和20年4月25日'),death:'平成12年1月2日',sex:'female' as const,unreadable:['birth_date','death_date','sex'] as DraftFacts['people'][number]['unreadable']}
 const p=factsToDraft(facts([input]),'uncertain').people[0]
 expect(p.birth).toMatchObject({original_date:input.birth,date:null})
 expect(p.death).toMatchObject({original_date:input.death,date:null})
 expect(p.sex).toBeNull()
 expect(p.unreadable).toEqual(input.unreadable)
})

it('同じ氏名・日付でも判読不能があれば他書類の人物へ自動統合しない',()=>{
 const clear=factsToDraft(facts([person('a','昭和20年4月25日')]),'clear')
 for(const field of ['name','birth_date'] as const){
   const uncertain=factsToDraft(facts([{...person('a','昭和20年4月25日'),unreadable:[field]}]),'uncertain')
   // 保存済みの旧結果にも、判読不能と変換済み値が共存し得る。
   uncertain.people[0].birth.date='1945-04-25'
   expect(mergeFamilyTreeData(clear,uncertain).data.people).toHaveLength(2)
   expect(mergeFamilyTreeData(uncertain,clear).data.people).toHaveLength(2)
   expect(mergeFamilyTreeData(uncertain,uncertain).data.people).toHaveLength(1)
   const legacy=(data:typeof clear)=>({...data,people:data.people.map(p=>({...p,extraction_mode:undefined}))})
   expect(mergeFamilyTreeData(legacy(clear),legacy(uncertain)).data.people).toHaveLength(2)
 }
})

const couple = (evidence: string, more: DraftFacts['relations'] = []) => factsToDraft(
  facts([person('a'), person('b')], [{ ...relation('a','b','spouse'), evidence }, ...more]), 'couple')
it('婚姻日の明記があれば原文と日付を復元し、先にある根拠より明示値を優先する', () => {
  const evidence = '【婚姻日】大正拾年弐月三日'
  expect(couple(evidence).families[0].marriage_date).toEqual({original_date:'大正拾年弐月三日',date:'1921-02-03'})
  expect(couple(evidence,[{...relation('b','a','spouse'),marriage:'大正十年三月一日'}]).families[0].marriage_date.date).toBe('1921-03-01')
})
it('両欄で一致した婚姻届出日は夫婦の要確認に残す', () => {
  const data = couple('昭和弐年五月三日花子ト婚姻届出 / 昭和二年五月三日太郎と婚姻届出')
  expect(data.families[0].marriage_date.date).toBeNull()
  expect(data.crossCheckIssues).toContainEqual(expect.objectContaining({personIds:data.families[0].parents,message:expect.stringContaining('昭和弐年五月三日')}))
})
it.each(['明治三年一月一日婚姻','昭和十年二月三十日婚姻','昭和二年一月一日入籍後婚姻','昭和三年五月二日婚姻届受理','大正元年八月一日婚姻／大正二年八月一日婚姻','昭和十年一月一日婚姻取消'])('別の出来事・矛盾・換算できない日を補わない %s', evidence => {
  expect(couple(evidence).families[0].marriage_date.date).toBeNull()
})

it('夫・妻の氏名欄が続く届出は関係の当事者と一致する場合だけ要確認に残す', () => {
  const evidence = '昭和十年三月二日bと婚姻届出'
  expect(couple('夫 妻 / ' + evidence).crossCheckIssues).toContainEqual(expect.objectContaining({message:expect.stringContaining('婚姻届出日')}))
  expect(couple('夫 妻 / 昭和十年三月二日婚姻').families[0].marriage_date.date).toBeNull()
  const result = couple(evidence + ' / 夫 a / 妻：確認b')
  expect(result.crossCheckIssues).toContainEqual(expect.objectContaining({message:expect.stringContaining('婚姻届出日')}))
  expect(result.families[0].marriage_date.date).toBeNull()
  for (const other of ['夫 別人', '妻 b 昭和十一年一月一日', '妻 b / 不受理']) {
    expect(couple(evidence + ' / ' + other).crossCheckIssues).toEqual([])
  }
  expect(couple('昭和十年三月二日婚姻 / 夫 a').families[0].marriage_date.date).toBeNull()
})

it('出生地・死亡地・続柄も判読不能と示せ、その値は確定値として残さない',()=>{
 const p={...person('a'),birth_place:'推測の村',death_place:'推測の町',relation_to_head:'長男',unreadable:['birth_place','death_place','relation_to_family_head'] as DraftFacts['people'][number]['unreadable']}
 const draft=factsToDraft(facts([p]),'unreadable-places')
 expect(draft.people[0].birth.place).toBeNull()
 expect(draft.people[0].death.place).toBeNull()
 expect(draft.people[0].relation_to_family_head).toBeNull()
 expect(draft.people[0].unreadable).toEqual(['birth_place','death_place','relation_to_family_head'])
})
it('どの読み取り形式でも続柄を「父母との続柄」として求める（形式ごとに定義が割れない）',async()=>{
 const { RELATION_TO_PARENTS_DESCRIPTION, kosekiResultSchema } = await import('./schema')
 const { draftFactsSchema } = await import('./draftFacts')
 const { compactFactsSchema } = await import('./compactFacts')
 const { eventDraftSchema } = await import('./eventDraft')
 expect(kosekiResultSchema.shape.people.element.shape.relation_to_family_head.description).toBe(RELATION_TO_PARENTS_DESCRIPTION)
 expect(draftFactsSchema.shape.people.element.shape.relation_to_head.description).toBe(RELATION_TO_PARENTS_DESCRIPTION)
 expect(compactFactsSchema.shape.people.element.shape.h.description).toBe(RELATION_TO_PARENTS_DESCRIPTION)
 expect(eventDraftSchema.shape.people.element.shape.head.description).toBe(RELATION_TO_PARENTS_DESCRIPTION)
})
