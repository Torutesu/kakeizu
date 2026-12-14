import readingRules from './readingRules.generated.json'
import { z } from 'zod'
import { draftFactsSchema, type DraftFacts } from './draftFacts'
import { RELATION_TO_PARENTS_DESCRIPTION } from './schema'

// 同じ情報を短いキーで返す通信形式。日付・根拠・判読不能を省いて速く見せない。
const person = draftFactsSchema.shape.people.element.shape
const relation = draftFactsSchema.shape.relations.element.shape
export const compactFactsSchema = z.object({
  people: z.array(z.object({
    id: person.ref.describe('この画像内の人物ref。p1,p2など。'),
    s: person.surname.describe('姓'), n: person.given_name.describe('名'),
    sex: person.sex,
    b: person.birth.describe('生年月日の原文'), d: person.death.describe('没年月日の原文'),
    bp: person.birth_place.describe('出生地'), dp: person.death_place.describe('死亡地'),
    h: person.relation_to_head.describe(RELATION_TO_PARENTS_DESCRIPTION),
    u: person.unreadable.describe('判読不能の項目'), notes: person.notes,
  })),
  relations: z.array(z.object({
    a: relation.from.describe('関係のfrom。親子・養子は親のid'),
    b: relation.to.describe('関係のto。親子・養子は子のid'),
    k: relation.kind, e: relation.evidence, u: relation.uncertain,
    m: relation.marriage.describe('婚姻日の原文'), d: relation.divorce.describe('離婚日の原文'),
  })),
  registry: draftFactsSchema.shape.registry,
})
export type CompactFacts = z.infer<typeof compactFactsSchema>

export function expandCompactFacts(input: unknown): DraftFacts {
  const value = compactFactsSchema.parse(input)
  return draftFactsSchema.parse({
    people: value.people.map(p => ({ ref:p.id, surname:p.s, given_name:p.n, sex:p.sex,
      birth:p.b, death:p.d, birth_place:p.bp, death_place:p.dp, relation_to_head:p.h,
      unreadable:p.u, notes:p.notes })),
    relations: value.relations.map(r => ({ from:r.a, to:r.b, kind:r.k, evidence:r.e,
      uncertain:r.u, marriage:r.m, divorce:r.d })),
    registry: value.registry,
  })
}

export function compactFacts(value: DraftFacts): CompactFacts {
  return compactFactsSchema.parse({
    people: value.people.map(p => ({ id:p.ref, s:p.surname, n:p.given_name, sex:p.sex,
      b:p.birth, d:p.death, bp:p.birth_place, dp:p.death_place, h:p.relation_to_head,
      u:p.unreadable, notes:p.notes })),
    relations: value.relations.map(r => ({ a:r.from, b:r.to, k:r.kind, e:r.evidence,
      u:r.uncertain, m:r.marriage, d:r.divorce })),
    registry: value.registry,
  })
}

export const COMPACT_TASK = readingRules.active.compact
