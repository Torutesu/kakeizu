// @vitest-environment node
import { expect, it } from 'vitest'
import { compactFacts, expandCompactFacts } from './compactFacts'
import { factsToDraft, type DraftFacts } from './draftFacts'

const facts: DraftFacts = {
  people: [{ ref:'p1', surname:'甲野', given_name:'太郎', sex:null, birth:'明治三年五月一日', death:null,
    birth_place:null, death_place:null, relation_to_head:'戸主', unreadable:['death_date'], notes:['末尾は判読不能'] },
  { ref:'p2', surname:'甲野', given_name:'花子', sex:'female', birth:'昭和二年十月六日', death:null,
    birth_place:'架空村', death_place:null, relation_to_head:null, unreadable:[], notes:[] }],
  relations:[{from:'p1',to:'p2',kind:'adoption',evidence:'太郎ノ養女花子',uncertain:true,marriage:null,divorce:null}],
  registry:{domicile:'架空村',head:'甲野太郎',type:'removed'},
}
it('原文・空欄・判読不能・関係の保留を失わず既存形式へ戻す',()=>{
  expect(expandCompactFacts(compactFacts(facts))).toEqual(facts)
  expect(factsToDraft(expandCompactFacts(compactFacts(facts)),'fixed')).toEqual(factsToDraft(facts,'fixed'))
})
it('短縮形式の欠けた情報を推測で補って受理しない',()=>{
  const value=compactFacts(facts)
  expect(()=>expandCompactFacts({...value,people:value.people.map(({u:_u,...p})=>p)})).toThrow()
  expect(()=>expandCompactFacts({...value,relations:[{...value.relations[0],u:'false'}]})).toThrow()
})
it('関係の未知の人物参照は既存処理と同じく保留する',()=>{
  const value=compactFacts(facts);value.relations[0]={...value.relations[0],b:'unknown',u:false}
  const data=factsToDraft(expandCompactFacts(value),'fixed')
  expect(data.families).toHaveLength(0)
  expect(data.crossCheckIssues).toEqual(expect.arrayContaining([expect.objectContaining({code:'draft_relation_pending'})]))
})
