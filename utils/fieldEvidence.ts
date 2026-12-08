import { z } from 'zod'
import { canonicalJson } from './mergeTreeChanges'
import type { PersonData } from './familyDataProcessor'

export const reviewFieldSchema = z.enum(['name', 'birth_date', 'death_date', 'relation_to_family_head'])
export type ReviewField = z.infer<typeof reviewFieldSchema>
/** 原本を正立させたページに対する0〜1の範囲。AIの推定座標とは区別する。 */
export const sourceRegionSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.01).max(1), height: z.number().min(0.01).max(1) })
  .refine(r => r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001, '範囲がページの外です')
export type SourceRegion = z.infer<typeof sourceRegionSchema>
export const fieldReviewResultSchema = z.object({ candidates: z.array(z.object({
  subject: z.string().max(200), value: z.string().max(500).nullable(), quote: z.string().max(1500),
  uncertain: z.boolean(),
})).max(20), note: z.string().max(1500) })
export type FieldReviewResult = z.infer<typeof fieldReviewResultSchema>
export interface FieldEvidence {
  id: string
  field: ReviewField
  fileId: string
  page: number
  region: SourceRegion
  /** 初回は読取領域であり、項目の正確な位置を意味しない。再確認は利用者が指定した範囲。 */
  kind: 'extraction' | 'review'
  value: string | null
  uncertain: boolean
  result?: FieldReviewResult
}
export function fieldValue(person: PersonData, field: ReviewField): string | null {
  if (field === 'name') return `${person.name.surname} ${person.name.given_name}`.trim() || null
  if (field === 'birth_date') return person.birth.original_date ?? person.birth.date
  if (field === 'death_date') return person.death.original_date ?? person.death.date
  return person.relation_to_family_head ?? null
}
/** 編集後の現在値と、転記時の原文候補を混同しない。 */
export function currentFieldValue(person: PersonData, field: ReviewField): string | null {
  if (field === 'birth_date') return person.birth.date ?? person.birth.original_date
  if (field === 'death_date') return person.death.date ?? person.death.original_date
  return fieldValue(person, field)
}
export function mergeFieldEvidence(a?: FieldEvidence[], b?: FieldEvidence[]): FieldEvidence[] {
  return [...new Map([...(a ?? []), ...(b ?? [])].map(e => [canonicalJson(e), e])).values()]
}
export function initialFieldEvidence(person: PersonData, fileId: string, page: number, tile: number, columns = false): FieldEvidence[] {
  const region = tile < 0 ? { x: 0, y: 0, width: 1, height: 1 } : columns
    ? { x: tile * 0.2, y: 0, width: 0.4, height: 1 }
    : { x: tile % 2 ? 0.4 : 0, y: tile < 2 ? 0 : 0.4, width: 0.6, height: 0.6 }
  return reviewFieldSchema.options.flatMap(field => {
    const value = fieldValue(person, field), uncertain = !!person.unreadable?.includes(field)
    return value || uncertain ? [{ id: `${person.id}:${field}:${fileId}:${page}:${tile}:${columns}`, field, fileId, page, region, kind: 'extraction' as const, value, uncertain }] : []
  })
}
