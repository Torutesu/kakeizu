import { expect, it } from 'vitest'
import { exportWarnings, reviewDate } from './exportReview'

it('未変換の日付と判読困難な候補を欠落扱いしない', () => {
  const date = { original_date: '明治某年', date: null }
  expect(reviewDate(date)).toBe('明治某年')
  expect(reviewDate(date, true)).toContain('要確認')
  expect(reviewDate(undefined)).toBe('記載なし')
})
it('束の失敗を優先し、取得不良や未保存を警告する', () => {
  expect(exportWarnings([
    { documentGroupId: 'a', analysisStatus: 'failed' },
    { documentGroupId: 'a', analysisStatus: 'pending' },
    { documentGroupId: 'b', analysisStatus: 'pending' },
  ], false, false, true, [])).toEqual(['解析失敗 1通', '解析未完了 1通'])
  expect(exportWarnings([], false, true, false, [])).toHaveLength(2)
  expect(exportWarnings([], false, false, true, [])).toEqual([])
})
