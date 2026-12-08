import '../server-guard'
import sharp from 'sharp'
import { renderPdfPages } from './pdfPreprocess'
import { sourceRegionSchema, type SourceRegion } from '@/utils/fieldEvidence'
import type { AnalysisPart, AnalysisInput } from './types'

/** 表示と送信で同じ正立ページを使い、PDFの別ページや回転前の座標を切り出さない。 */
export async function reviewPage(part: AnalysisPart, page: number): Promise<Buffer> {
  if (!Number.isInteger(page) || page < 1 || page > 20 || (part.mimeType !== 'application/pdf' && page !== 1)) throw Error('INVALID_PAGE')
  const rendered = part.mimeType === 'application/pdf' ? (await renderPdfPages(part, 4200, page))[0] : part
  if (!rendered) throw Error('INVALID_PAGE')
  return sharp(Buffer.from(rendered.base64Data, 'base64'), { limitInputPixels: 50_000_000 }).rotate()
    .resize({ width: 4200, height: 4200, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
}
export async function reviewInput(page: Buffer, selected: SourceRegion): Promise<AnalysisInput> {
  const r = sourceRegionSchema.parse(selected), { width, height } = await sharp(page).metadata()
  if (!width || !height) throw Error('INVALID_IMAGE')
  // 周囲の欄名も少し残す。選択外を回答に含めない指示と、全体の小画像を併用する。
  const x = Math.max(0, r.x - 0.025), y = Math.max(0, r.y - 0.025)
  const left = Math.floor(x * width), top = Math.floor(y * height)
  const right = Math.min(width, Math.ceil((r.x + r.width + 0.025) * width))
  const bottom = Math.min(height, Math.ceil((r.y + r.height + 0.025) * height))
  const crop = await sharp(page).extract({ left, top, width: right - left, height: bottom - top })
    .resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  const overview = await sharp(page).resize({ width: 700, height: 700, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  return { parts: [overview, crop].map(bytes => ({ mimeType: 'image/png', base64Data: bytes.toString('base64') })) }
}
