import readingRules from './readingRules.generated.json'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '@/utils/mergeTreeChanges'
import { marriageEvidence } from './marriageEvidence'
import { parseWareki } from '@/utils/wareki'
import type { FamilyTreeData, FamilyData } from '@/utils/familyDataProcessor'
import { RELATION_TO_PARENTS_DESCRIPTION } from './schema'

// 完成した家系図をAIに求めない。読めた記載を小さな構造で返し、変換・組立てはコードで行う。
export const DRAFT_SYSTEM = readingRules.active.system
export const DRAFT_TASK = readingRules.active.task
const nullableText = z.string().nullable()
export const draftFactsSchema = z.object({
  people: z.array(z.object({
    ref: z.string(), surname: z.string(), given_name: z.string(), sex: z.enum(['male','female']).nullable(),
    birth: nullableText, death: nullableText, birth_place: nullableText, death_place: nullableText,
    relation_to_head: nullableText.describe(RELATION_TO_PARENTS_DESCRIPTION),
    // 指示は「記載がない」と「読めない」を分けるよう求めている。出生地・死亡地・続柄も読めないと
    // 示せないと、記載が無い（null）か推測で埋めるしかなかった
    unreadable: z.array(z.enum(['name','sex','birth_date','death_date','birth_place','death_place','relation_to_family_head'])),
    notes: z.array(z.string()).describe('判読や人物特定に迷った点。記載がないだけなら含めない。'),
  })),
  relations: z.array(z.object({
    from: z.string(), to: z.string(), kind: z.enum(['parent_child','adoption','spouse']),
    evidence: z.string().describe('関係を示す原文。親子はfromが親、toが子。'),
    uncertain: z.boolean(), marriage: nullableText, divorce: nullableText,
  })),
  registry: z.object({ domicile: nullableText, head: nullableText, type: z.enum(['current','removed','revised']).nullable() }).nullable(),
})
export type DraftFacts = z.infer<typeof draftFactsSchema>
const hash = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0,24)
function date(original: string | null) {
  // 西暦を計算できない場合も原文を失わない。旧暦や不完全な日付は既存の確認機能に渡す。
  const iso = original?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? null
  const validIso = iso && !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().slice(0,10) === iso ? iso : null
  const parsed = parseWareki(original).date
  const converted = parsed && !parsed.isLunarCalendar ? `${parsed.year}-${parsed.month === null ? 'XX' : String(parsed.month).padStart(2,'0')}-${parsed.day === null ? 'XX' : String(parsed.day).padStart(2,'0')}` : null
  return { original_date: original, date: validIso ?? converted }
}
function dateError(original: string | null): string | null {
  if (original && /^\d{4}-\d{2}-\d{2}$/.test(original) && !date(original).date) return '存在しない西暦日付です'
  return parseWareki(original).error
}
export function factsToDraft(facts: DraftFacts, scope: string, deduplicateRepeated = true): FamilyTreeData {
  // 重複refはどちらを指すか分からない。人物は残すが、そのrefの関係は結ばない。
  const refs = new Map<string,string>()
  const duplicate = new Set(facts.people.filter((p,i,a)=>a.findIndex(q=>q.ref===p.ref)!==i).map(p=>p.ref))
  let people = facts.people.map((p,index) => {
    const dateNotes = ([['生年月日',p.birth],['没年月日',p.death]] as const).flatMap(([label,value]) => {
      const error=dateError(value)
      return error ? [`${label}の原文は日付として成立しません。原本を確認してください。${error}`] : []
    })
    const id = `fact-${hash([scope,p.ref,p.surname,p.given_name,p.birth,index])}`
    if (!duplicate.has(p.ref)) refs.set(p.ref,id)
    // 値と判読不能が同時に返っても、確定値へ昇格させない。原文候補は照合用に残す。
    const birth = date(p.birth), death = date(p.death)
    if (p.unreadable.includes('birth_date')) birth.date = null
    if (p.unreadable.includes('death_date')) death.date = null
    const unreadablePart = (field: 'birth_place' | 'death_place' | 'relation_to_family_head', value: string | null) =>
      p.unreadable.includes(field) ? null : value
    return { id, generation: null, sex: p.unreadable.includes('sex') ? null : p.sex, name: { surname: p.surname, given_name: p.given_name },
      birth: { ...birth, place: unreadablePart('birth_place', p.birth_place) }, death: { ...death, place: unreadablePart('death_place', p.death_place) }, unreadable: p.unreadable, relation_to_family_head: unreadablePart('relation_to_family_head', p.relation_to_head),
      extraction_mode: 'facts' as const, extraction_notes: [...p.notes, ...dateNotes, ...(!p.surname.trim() || !p.given_name.trim() ? ['氏名の一部をこのページだけでは確定できません。姓や名前を原本で確認してください。'] : []), ...(duplicate.has(p.ref) ? ['人物の参照が重複しています。原本で関係を確認してください。'] : [])],
      extracted_evidence: facts.relations.filter(r=>r.from===p.ref || r.to===p.ref).map(r=>r.evidence).filter(Boolean),
    }
  })
  // 同じページで本文と氏名欄から同一の記載を二重抽出する場合がある。
  // 複数書類の曖昧な名寄せとは分け、氏名・完全な生年月日を含む全属性の完全一致だけ扱う。
  // 参照IDを先に作るので、後続人物のIDや保存済みの出典はずらさない。
  const repeated = new Map<string, number[]>()
  facts.people.forEach((p, index) => {
    if (!deduplicateRepeated || duplicate.has(p.ref) || !p.surname.trim() || !p.given_name.trim() || p.unreadable.length || !/^\d{4}-\d{2}-\d{2}$/.test(people[index].birth.date ?? '')) return
    const { ref: _ref, notes: _notes, ...attributes } = p
    const key = canonicalJson(attributes), group = repeated.get(key) ?? []
    group.push(index); repeated.set(key, group)
  })
  const removed = new Set<string>()
  for (const group of repeated.values()) {
    if (group.length < 2) continue
    const groupRefs = new Set(group.map(index => facts.people[index].ref))
    // 相互の親子・配偶者関係があるなら別人の可能性を優先する。
    if (facts.relations.some(r => groupRefs.has(r.from) && groupRefs.has(r.to))) continue
    // 明記された親が違う場合も、同じ氏名・日付を理由に統合しない。
    const parentSets = group.map(index => facts.relations.filter(r => (r.kind === 'parent_child' || r.kind === 'adoption') && r.to === facts.people[index].ref).map(r => `${r.kind}:${r.from}`).sort())
    const nonEmptyParents = parentSets.filter(parents => parents.length)
    if (nonEmptyParents.some(parents => canonicalJson(parents) !== canonicalJson(nonEmptyParents[0]))) continue
    const keep = people[group[0]]
    for (const index of group.slice(1)) {
      const other = people[index]
      refs.set(facts.people[index].ref, keep.id)
      keep.extraction_notes = [...new Set([...keep.extraction_notes, ...other.extraction_notes])]
      keep.extracted_evidence = [...new Set([...keep.extracted_evidence, ...other.extracted_evidence])]
      removed.add(other.id)
    }
  }
  people = people.filter(p => !removed.has(p.id))
  const crossCheckIssues: NonNullable<FamilyTreeData['crossCheckIssues']> = []
  for (const p of people) for (const note of p.extraction_notes) crossCheckIssues.push({ code:'draft_pending',severity:'warning',personIds:[p.id],message:note })
  const parents = new Map<string,{ child:string; parents:Set<string>; type:'blood'|'adoption' }>()
  const spouses: Array<{ parents:string[]; marriage:string|null; divorce:string|null; evidence:string }> = []
  for (const r of facts.relations) {
    const from=refs.get(r.from),to=refs.get(r.to)
    if (r.uncertain || !r.evidence.trim() || !from || !to || from===to) {
      crossCheckIssues.push({code:'draft_relation_pending',severity:'warning',personIds:[from,to].filter((id):id is string=>!!id),message:`関係を保留しました。原本を確認してください。${r.evidence}`})
      continue
    }
    if(r.kind==='spouse') { spouses.push({parents:[from,to].sort(),marriage:r.marriage,divorce:r.divorce,evidence:r.evidence});continue }
    const type=r.kind==='adoption'?'adoption':'blood',key=`${to}:${type}`
    const group=parents.get(key)??{child:to,parents:new Set<string>(),type};group.parents.add(from);parents.set(key,group)
  }
  const families:FamilyData[]=[]
  for(const group of parents.values()) {
    const ids=[...group.parents].sort()
    if(ids.length>2) { crossCheckIssues.push({code:'draft_relation_pending',severity:'warning',personIds:[group.child,...ids],message:'親の候補が3人以上いるため関係を保留しました。原本で確認してください。'});continue }
    let family=families.find(f=>canonicalJson(f.parents)===canonicalJson(ids)&&f.relation_type===group.type)
    if(!family){family={id:`family-${hash([scope,ids,group.type])}`,parents:ids,children:[],marriage_date:date(null),divorce_date:date(null),relation_type:group.type};families.push(family)}
    family.children.push(group.child)
  }
  for(const pair of spouses) {
    let family=families.find(f=>canonicalJson(f.parents)===canonicalJson(pair.parents)&&f.relation_type==='blood')
    if(!family){family={id:`family-${hash([scope,pair.parents,'blood'])}`,parents:pair.parents,children:[],marriage_date:date(null),divorce_date:date(null),relation_type:'blood'};families.push(family)}
    for(const [field,value] of [['marriage_date',pair.marriage],['divorce_date',pair.divorce]] as const) {
      if(!value)continue
      const error=dateError(value)
      if(error) crossCheckIssues.push({code:'draft_pending',severity:'warning',personIds:pair.parents,message:`婚姻・離婚日の原文は日付として成立しません。原本を確認してください。${error}`})
      if(family[field].original_date && family[field].original_date!==value) crossCheckIssues.push({code:'source_date_conflict',severity:'warning',personIds:pair.parents,message:`日付の記載が食い違っています: ${family[field].original_date} / ${value}。原本を確認してください。`})
      else family[field]=date(value)
    }
  }
  // 先に全ての明示値を処理し、後から現れる配偶者欄を上書きしない。
  for (const family of families) {
    if (family.relation_type !== 'blood' || family.parents.length !== 2 || family.marriage_date.original_date) continue
    const records = spouses.filter(pair => pair.parents.every((id, i) => id === family.parents[i]))
    if (!records.length) continue
    const names = people.filter(p => family.parents.includes(p.id) && !p.unreadable.includes('name')).map(p => p.name)
    const found = records.map(pair => marriageEvidence(pair.evidence, names))
    const first = found[0]
    if (!first || found.some(item => !item || date(item.original).date !== date(first.original).date)) continue
    if (found.some(item => item?.filing)) {
      crossCheckIssues.push({code:'draft_pending',severity:'warning',personIds:family.parents,
        message:`婚姻届出日の記載があります（${first.original}）。婚姻日は未確定です。原本で確認してください。`})
    } else {
      family.marriage_date = date(first.original)
    }
  }
  return { people, families, crossCheckIssues,
    ...(facts.registry ? {registries:[{id:`registry-${hash([scope,facts.registry])}`,registered_domicile:facts.registry.domicile,head_of_family:facts.registry.head,registry_type:facts.registry.type,member_ids:people.map(p=>p.id)}]}:{}) }
}
