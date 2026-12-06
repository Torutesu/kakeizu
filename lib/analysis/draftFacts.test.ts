// @vitest-environment node
import { expect, it } from 'vitest'
import { factsToDraft, type DraftFacts } from './draftFacts'
import { mergeFamilyTreeData } from '@/utils/mergeFamilyData'
import { processFamilyData, toFamilyTreeData } from '@/utils/familyDataProcessor'
const person = (ref:string, birth:string|null=null):DraftFacts['people'][number] => ({ref,surname:'確認',given_name:ref,sex:null,birth,death:null,birth_place:null,death_place:null,relation_to_head:null,unreadable:[],notes:[]})
const relation = (from:string,to:string,kind:DraftFacts['relations'][number]['kind'],uncertain=false):DraftFacts['relations'][number] => ({from,to,kind,uncertain,evidence:'原文の関係記載',marriage:null,divorce:null})
const facts = (people=[person('p1')],relations:DraftFacts['relations']=[]):DraftFacts => ({people,relations,registry:null})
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
