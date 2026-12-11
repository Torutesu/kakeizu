// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { compileReadingRules, generatedReadingRules } from '../../scripts/compile-reading-rules.mjs'
import { DRAFT_SYSTEM, DRAFT_TASK } from './draftFacts'
import { COMPACT_TASK } from './compactFacts'

const markdown = readFileSync(new URL('../../docs/KOSEKI_READING_RULES.md', import.meta.url), 'utf8')

it('MDの変更を生成物へ反映し忘れたまま公開しない', () => {
  expect(readFileSync(new URL('./readingRules.generated.json', import.meta.url), 'utf8')).toBe(generatedReadingRules(markdown))
})

it('管理元の移動だけで既存ジョブの送信文や入力トークンを変えない', () => {
  const digest = (text: string) => createHash('sha256').update(text).digest('hex')
  // G-137の送信文。採用時は既存ジョブの互換性と比較結果を確認して更新する。
  expect(digest(DRAFT_SYSTEM)).toBe('01259f3010a6054bed49758737dabddecceb8ea3d7e8bf289afe18946443fc49')
  expect(digest(DRAFT_TASK)).toBe('ebd1bb0a0314f4e8a115d54e5782c18f60ec38d4301bc387248d76a484a28ac4')
  expect(digest(COMPACT_TASK)).toBe('b37cda765a7ff0bed80af1570d451dffce2507c51decc741b96d9bd536723907')
})

it('解説や候補を直しても採用済み指示には混ざらない', () => {
  const base = compileReadingRules(markdown)
  const changed = markdown.replace(base.candidate.system, '未採用の別案') + '\n送信してはいけない解説\n'
  expect(compileReadingRules(changed).active).toEqual(base.active)
})

it.each([
  ['重複', (s: string) => s + '\n```reading:active-task\n別の指示\n```'],
  ['未知のブロック', (s: string) => s.replace('reading:active-task', 'reading:unknown')],
  ['空欄', (s: string) => s.replace(DRAFT_TASK, ' ')],
  ['欠落', (s: string) => s.replace(/```reading:active-task\n[\s\S]*?\n```/, '')],
  ['候補の肥大化', (s: string) => s.replace(compileReadingRules(s).candidate.system, '長'.repeat(DRAFT_SYSTEM.length + 1))],
])('%sを生成時に拒否する', (_name, change) => {
  expect(() => compileReadingRules(change(markdown))).toThrow()
})
