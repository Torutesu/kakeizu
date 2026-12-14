import type { KosekiFile } from '../lib/db/kosekiFiles'
import type { ConsistencyIssue } from './consistency'

export function reviewDate(field: { date: string | null; original_date: string | null } | undefined, unreadable = false) {
  const original = field?.original_date?.trim()
  const date = field?.date
  const value = original && original !== date ? (date ? date + '（原文 ' + original + '）' : original) : date
  if (unreadable) return value ? '要確認（読取候補） ' + value : '読み取り失敗'
  return value || '記載なし'
}

// 画像を束ねた書類は一通として数え、失敗と未完了に二重計上しない。
export function exportWarnings(files: Pick<KosekiFile, 'documentGroupId' | 'analysisStatus'>[],
  loading: boolean, failed: boolean, saved: boolean, issues: ConsistencyIssue[]) {
  const lines: string[] = []
  if (!saved) lines.push('サーバーへの保存が完了していません。')
  if (failed) lines.push('戸籍一覧を取得できません。')
  else if (loading) lines.push('戸籍一覧を取得中です。')
  else {
    const incomplete = new Map<string, string>()
    for (const { documentGroupId: id, analysisStatus: status } of files) {
      if (status !== 'success' && incomplete.get(id) !== 'failed') incomplete.set(id, status)
    }
    const errors = [...incomplete.values()].filter(status => status === 'failed').length
    if (errors) lines.push('解析失敗 ' + errors + '通')
    if (incomplete.size > errors) lines.push('解析未完了 ' + (incomplete.size - errors) + '通')
  }
  if (issues.length) lines.push('要確認 ' + issues.length + '件')
  return lines
}
