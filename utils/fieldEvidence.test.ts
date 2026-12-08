import { expect, it } from 'vitest'
import { currentFieldValue, initialFieldEvidence, mergeFieldEvidence, sourceRegionSchema } from './fieldEvidence'
import { processFamilyData, toFamilyTreeData, type PersonData } from './familyDataProcessor'
import { mergeFamilyTreeData } from './mergeFamilyData'
const person: PersonData = { id:'p',generation:null,sex:null,name:{surname:'甲野',given_name:'太郎'},birth:{date:null,original_date:'昭和二年十月六日',place:null},death:{date:null,original_date:null,place:null},unreadable:['birth_date'] }
it('判読保留の原文と実際の切出し領域を保持し、未記載項目の根拠を作らない',()=>{
 const e=initialFieldEvidence(person,'f',2,3)
 expect(e.map(x=>x.field)).toEqual(['name','birth_date'])
 expect(e[1]).toMatchObject({value:'昭和二年十月六日',uncertain:true,fileId:'f',page:2,region:{x:0.4,y:0.4,width:0.6,height:0.6}})
})
it('範囲外・ゼロ面積・非有限値は拒否する',()=>{
 for(const r of [{x:0.9,y:0,width:0.2,height:1},{x:0,y:0,width:0,height:1},{x:NaN,y:0,width:1,height:1}])expect(sourceRegionSchema.safeParse(r).success).toBe(false)
})
it('再取り込みで別書類の候補を失わず、同じ記録は増やさない',()=>{
 const a=initialFieldEvidence(person,'a',1,-1),b=initialFieldEvidence(person,'b',2,-1)
 const result=mergeFamilyTreeData({people:[{...person,field_evidence:a}],families:[]},{people:[{...person,field_evidence:b}],families:[]}).data
 expect(result.people[0].field_evidence).toEqual([...a,...b])
 expect(mergeFieldEvidence(result.people[0].field_evidence,b)).toHaveLength(4)
 const processed=processFamilyData(result)
 expect(toFamilyTreeData(processed.persons,processed.families).people[0].field_evidence).toEqual([...a,...b])
})

it('手で修正した現在値を、初回の原文候補と取り違えない',()=>{
 const corrected={...person,birth:{...person.birth,date:'1927-10-07'}}
 expect(currentFieldValue(corrected,'birth_date')).toBe('1927-10-07')
 expect(initialFieldEvidence(corrected,'f',1,-1)[1].value).toBe('昭和二年十月六日')
})
