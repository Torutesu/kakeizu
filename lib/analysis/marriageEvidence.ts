import { parseWareki } from '@/utils/wareki'

// 年月日が一つに絞れ、出来事が婚姻だけの短い記載に限定する。
// 同じ夫婦の両欄で大字が異なっても、原文を残したまま年月日を比較する。
const number = '[元〇零一二三四五六七八九十壱壹弐貳弍参參肆伍陸漆柒捌玖拾廿卅０-９0-9]{1,5}'
const fullDate = '(?:明治|大正|昭和|平成|令和)' + number + '年' + number + '月' + number + '日'

export function marriageEvidence(evidence: string) {
  const text = evidence.replace(/[\s　]/g, '')
  if (!text.includes('婚姻') || /離婚|再婚|取消|無効|訂正|抹消|不詳|不明|出生|死亡|入籍|転籍|養子|[?？□]/.test(text)) return null
  const entries = text.split(/[／/。；;]/).filter(Boolean)
  const dates = new Set<string>()
  let original = '', filing = false
  for (const entry of entries) {
    const match = entry.match(new RegExp('^(?:【?婚姻(?:年月日|日)】?[:：]?(' + fullDate + ')|(' + fullDate + ')(?:に|ニ|[^年月日届受婚姻]{1,32}[とト])?婚姻(届出|屆出|届|屆)?)$'))
    if (!match) return null
    const raw = match[1] || match[2]
    const parsed = parseWareki(raw).date
    if (!parsed || parsed.isLunarCalendar || !parsed.month || !parsed.day) return null
    dates.add([parsed.year, parsed.month, parsed.day].join('-'))
    original ||= raw
    filing ||= !!match[3]
  }
  return dates.size === 1 ? { original, filing } : null
}
