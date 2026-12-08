// @vitest-environment node
import { expect, it } from 'vitest'
import { eventsToDraft, type EventDraft } from './eventDraft'

const person = (id: string) => ({ id, s: '甲野', n: id, sex: null, head: null, unreadable: [] })
const event = (k: EventDraft['events'][number]['k'], a: string, b: string | null, d: string | null = null) => ({ k, a, b, d, p: null, q: '架空の記載', u: false })
const input = (): EventDraft => ({ people: ['親', '子', '養親'].map(person), events: [], registry: null })
it('出来事から生没日・実親・養親を分けて組み立てる', () => {
  const source = input()
  source.events = [event('birth', '子', null, '昭和二年十月六日'), event('parent', '親', '子'), event('adoption', '養親', '子')]
  const result = eventsToDraft(source, 'sample')
  expect(result.people[1].birth.date).toBe('1927-10-06')
  expect(result.families.map(f => f.relation_type).sort()).toEqual(['adoption', 'blood'])
  expect(result.people[1].extracted_evidence).toContain('架空の記載')
  expect(result.families.every(f => f.parents.length === 1)).toBe(true)
})
it('矛盾した日付は後続の一致でも確定に戻さず、両方の根拠を残す', () => {
  const source = input()
  source.events = [event('birth', '子', null, '昭和二年十月六日'), { ...event('birth', '子', null, '昭和三年十月六日'), q: '異なる記載' }, event('birth', '子', null, '昭和二年十月六日')]
  const child = eventsToDraft(source, 'sample').people[1]
  expect(child.birth.date).toBeNull()
  expect(child.unreadable).toContain('birth_date')
  expect(child.extracted_evidence).toEqual(['架空の記載', '異なる記載'])
})
it.each([{ u: true }, { q: '' }])('不確かな出来事は原文を残して日付を確定させない: %o', override => {
  const source = input()
  source.events = [{ ...event('death', '子', null, '平成二年一月一日'), ...override }]
  const child = eventsToDraft(source, 'sample').people[1]
  expect(child.death.date).toBeNull()
  expect(child.death.original_date).toBe('平成二年一月一日')
})
it('婚姻だけから親子を補わず、離婚を同じ夫婦に記録する', () => {
  const source = input()
  source.events = [event('marriage', '親', '養親', '昭和二十年一月一日'), event('divorce', '養親', '親', '昭和三十年一月一日')]
  const result = eventsToDraft(source, 'sample')
  expect(result.families).toHaveLength(1)
  expect(result.families[0]).toMatchObject({ children: [], marriage_date: { date: '1945-01-01' }, divorce_date: { date: '1955-01-01' } })
})
it('重複・存在しない参照や不正な出来事の対象を選び直さない', () => {
  const source = input()
  source.people.push(person('子'))
  source.events = [event('birth', '子', null, '平成二年一月一日'), event('death', '親', '子', '平成二年一月一日'), event('parent', '不明', '子')]
  const result = eventsToDraft(source, 'sample')
  expect(result.people.every(p => p.birth.date === null && p.death.date === null)).toBe(true)
  expect(result.families).toEqual([])
  expect(result.crossCheckIssues!.length).toBeGreaterThanOrEqual(3)
})
