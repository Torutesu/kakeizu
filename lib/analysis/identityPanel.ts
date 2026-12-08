import '../server-guard'
import sharp from 'sharp'
import type { AnalysisInput } from './types'
import { MAX_RENDERED_BYTES } from './pdfPreprocess'

/** 下段を横断する罫線があるときだけ、氏名欄の対応を確かめる補助画像を作る。
 * 罫線のない様式を推測で切らず、原本全体も常に渡す。 */
export async function identityPanel(input: AnalysisInput): Promise<{ input: AnalysisInput; enhanced: boolean }> {
  if (input.parts.length !== 1 || !input.parts[0].mimeType.startsWith('image/')) return { input, enhanced: false }
  const page = await sharp(Buffer.from(input.parts[0].base64Data, 'base64'), { limitInputPixels: 50_000_000 }).rotate().flatten({ background: '#fff' }).png().toBuffer()
  const original = await sharp(page).resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  const whole = { parts: [{ mimeType: 'image/png', base64Data: original.toString('base64') }] }
  const { data, info } = await sharp(page).resize({ width: 800, withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true })
  if (info.width < info.height * 1.1) return { input: whole, enhanced: false }
  let line = -1
  // 身分事項と氏名欄の境界は長い横罫線。文字の短い横画を境界と誤認しない。
  for (let y = Math.ceil(info.height * .5); y < info.height * .8 && line < 0; y++) {
    for (let step = -16; step <= 16; step++) {
      const slope = step * .0025
      let ink = 0, count = 0
      for (let x = Math.ceil(info.width * .15); x < info.width * .85; x += 2) {
        const yy = Math.round(y + (x - info.width / 2) * slope)
        if (Math.min(data[(yy - 1) * info.width + x], data[yy * info.width + x], data[(yy + 1) * info.width + x]) < 170) ink++
        count++
      }
      if (ink / count >= .88) { line = y; break }
    }
  }
  if (line < 0) return { input: whole, enhanced: false }
  const meta = await sharp(page).metadata(), width = meta.width!, height = meta.height!
  // 続柄の見出しと傾いた罫線も残し、右・左の境界を重ねる。
  const top = Math.max(0, Math.floor((line / info.height - .07) * height))
  const parts = [...whole.parts]
  for (const start of [45, 0]) {
    const left = Math.floor(width * start / 100)
    const crop = await sharp(page).extract({ left, top, width: Math.min(Math.ceil(width * 55 / 100), width - left), height: height - top }).png().toBuffer()
    parts.push({ mimeType: 'image/png', base64Data: crop.toString('base64') })
  }
  if (parts.reduce((sum, part) => sum + Buffer.byteLength(part.base64Data, 'base64'), 0) > MAX_RENDERED_BYTES) return { input: whole, enhanced: false }
  return { input: { parts }, enhanced: true }
}

export const IDENTITY_PANEL_TASK = '\n1枚目は原本全体、2・3枚目は同じページの下段を右・左に拡大した補助です。重複箇所を別人として数えないでください。氏名と生年月日は同じ人物欄を対応させ、上段の身分事項中に登場する別人の日付を欄の本人へ移さないでください。下段にない情報は全体の原本で確認してください。'
