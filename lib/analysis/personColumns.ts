import '../server-guard'
import sharp from 'sharp'
import type { AnalysisInput } from './types'

/** 人物欄であると断定せず、ページをほぼ貫く罫線だけを切出し候補にする。
 * 不確かな段組みでは分割しない。全画素を残し、空白判定による薄い文字の脱落を避ける。 */
export async function splitRuledColumns(input: AnalysisInput): Promise<{ input: AnalysisInput; columns: number }> {
  if (input.parts.length !== 1 || !input.parts[0].mimeType.startsWith('image/')) return { input, columns: 1 }
  const bytes = Buffer.from(input.parts[0].base64Data, 'base64')
  const normalized = await sharp(bytes).rotate().flatten({ background: '#fff' }).png().toBuffer()
  const { data, info } = await sharp(normalized).resize({ width: 900, withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  if (width < height * 1.1) return { input, columns: 1 }
  const candidates: Array<{ x: number; score: number }> = []
  // 余白と軽い傾きを許容するが、短い文字列を罫線と扱わない。
  for (let x = Math.ceil(width * .18); x < width * .82; x++) {
    let best = 0
    for (const slope of [-.025, -.0125, 0, .0125, .025]) {
      let ink = 0, samples = 0
      for (let y = Math.ceil(height * .1); y < height * .9; y += 2) {
        const xx = Math.round(x + (y - height / 2) * slope)
        if (Math.min(data[y * width + xx - 1], data[y * width + xx], data[y * width + xx + 1]) < 170) ink++
        samples++
      }
      best = Math.max(best, ink / samples)
    }
    if (best >= .82) candidates.push({ x, score: best })
  }
  const lines: number[] = []
  // 全欄を別々の画像にすると入力が膨らむため、長い罫線を優先して最大4領域にまとめる。
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.x - b.x)) {
    if (lines.every(x => Math.abs(x - candidate.x) >= width * .2)) lines.push(candidate.x)
    if (lines.length === 3) break
  }
  if (!lines.length) return { input, columns: 1 }
  const boundaries = [0, ...lines.sort((a, b) => a - b), width]
  const meta = await sharp(normalized).metadata()
  const originalWidth = meta.width!, originalHeight = meta.height!
  const parts = []
  // 境界に乗った文字は両側に少し残す。全体画像を重複送信せず、全欄を同じ呼出しで渡す。
  for (let i = boundaries.length - 2; i >= 0; i--) {
    const overlap = Math.ceil(originalHeight * .025) + 6
    const left = Math.max(0, Math.floor(boundaries[i] / width * originalWidth) - overlap)
    const right = Math.min(originalWidth, Math.ceil(boundaries[i + 1] / width * originalWidth) + overlap)
    const crop = await sharp(normalized).extract({ left, top: 0, width: right - left, height: originalHeight }).png().toBuffer()
    parts.push({ mimeType: 'image/png', base64Data: crop.toString('base64') })
  }
  return { input: { parts }, columns: parts.length }
}
