import { expect, it } from 'vitest'
import { processFamilyData, toFamilyTreeData, type FamilyTreeData } from './familyDataProcessor'
import { calculateTreeLayout } from './treeLayout'
const data: FamilyTreeData = {
 people: ['grandpa', 'grandma', 'dad', 'mom', 'child'].map(id => ({id, generation:1, sex:null, name:{surname:'架空',given_name:id}, birth:{date:null,original_date:null,place:null},death:{date:null,original_date:null,place:null}})),
 families: [
  {id:'a', parents:['grandpa','grandma'],children:['dad'],relation_type:'blood',marriage_date:{date:null,original_date:null},divorce_date:{date:null,original_date:null}},
  {id:'b', parents:['dad','mom'],children:['child'],relation_type:'blood',marriage_date:{date:null,original_date:null},divorce_date:{date:null,original_date:null}},
 ]
}
it('複数戸籍の相対世代が同じでも祖父母・両親・子が重ならない',()=>{
 const copy=structuredClone(data)
 const {persons,families}=processFamilyData(data)
 expect(persons.map(p=>p.generation)).toEqual([1,1,1,1,1])
 expect(toFamilyTreeData(persons,families).people.map(p=>p.generation)).toEqual(data.people.map(p=>p.generation))
 const positions=calculateTreeLayout(persons,families,g=>g*260)
 expect(data.people.map(p=>positions.get(p.id)!.y)).toEqual([260,260,520,520,780])
 expect(new Set([...positions.values()].map(p=>`${p.x},${p.y}`)).size).toBe(5)
 expect(data).toEqual(copy)
})
it('循環した関係では世代を変更しない',()=>{
 const input=structuredClone(data);input.families[1].children=['grandpa']
 expect(processFamilyData(input).persons.map(p=>p.generation)).toEqual([1,1,1,1,1])
})
it('手動配置の座標は維持する',()=>{
 const input=structuredClone(data);input.people[2].position={x:123,y:456}
 const {persons,families}=processFamilyData(input)
 expect(calculateTreeLayout(persons,families,g=>g*260).get('dad')).toEqual({x:123,y:456})
})
