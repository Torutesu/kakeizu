import { parseWareki } from '@/utils/wareki'

// 年月日が一つに絞れ、出来事が婚姻だけの短い記載に限定する。
// 同じ夫婦の両欄で大字が異なっても、原文を残したまま年月日を比較する。
const number = '[元〇零一二三四五六七八九十壱壹弐貳弍参參肆伍陸漆柒捌玖拾廿卅０-９0-9]{1,5}'
const fullDate = '(?:明治|大正|昭和|平成|令和)' + number + '年' + number + '月' + number + '日'

export function marriageEvidence(evidence: string, spouses: { surname: string; given_name: string }[] = []) {
  const text = evidence.replace(/[\s　]/g, '')
  if (!text.includes('婚姻') || /離婚|再婚|取消|無効|訂正|抹消|不詳|不明|出生|死亡|入籍|転籍|養子|[?？□]/.test(text)) return null
  // 届出の引用に夫・妻欄が併記されることがある。関係の両端に実在する氏名だけを除き、
  // 日付や訂正を含む別の文を読み飛ばさない。婚姻日の自動補完にはこの緩和を使わない。
  const names = new Set(spouses.filter(p => p.given_name.trim()).flatMap(p => [p.given_name, p.surname + p.given_name])
    .map(name => name.replace(/\s/g, '')))
  const entries = evidence.split(/[／/。；;]/).map(entry => entry.trim()).filter(Boolean).filter(entry => {
    // 氏名がなく「夫 妻」の見出しだけを引用する回答もある。届出の確認候補に限る。
    if (/婚姻[届屆]/.test(text) && /^(?:夫\s+妻|妻\s+夫)$/.test(entry)) return false
    const label = entry.match(/^[夫妻](?:\s+|[:：])(.+)$/)
    return !label || !/婚姻[届屆]/.test(text) || /[年月日届屆婚姻]/.test(label[1]) || !names.has(label[1].replace(/\s/g, ''))
  }).map(entry => entry.replace(/\s/g, ''))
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
