import '../server-guard'
import sharp from 'sharp'
import { renderPdfPages, countPdfPages, MAX_RENDERED_PAGES } from './pdfPreprocess'
import type { AnalysisInput, AnalysisPart } from './types'

export interface AnalysisSegment { part: number; page: number; tile: number }
export interface SegmentProgress { planning?: boolean; factsMode?: boolean; remaining: AnalysisSegment[]; failed: AnalysisSegment[]; completed: number; total: number }

/** 原本は保管したまま、読取対象を重なり付きの領域へ分ける。別会社のOCRは使わない。 */
export async function planSegments(input: AnalysisInput, pagesOnly = false): Promise<SegmentProgress> {
  const remaining: AnalysisSegment[] = []
  for (let part = 0; part < input.parts.length; part++) {
    const source = input.parts[part]
    const count = source.mimeType === 'application/pdf' ? await countPdfPages(source) : 1
    if (remaining.length / (pagesOnly ? 1 : 4) + count > MAX_RENDERED_PAGES) throw Error('PDF_PAGE_LIMIT')
    for (let page = 1; page <= count; page++) for (let tile = pagesOnly ? -1 : 0; tile < (pagesOnly ? 0 : 4); tile++) remaining.push({ part, page, tile })
  }
  return { ...(pagesOnly ? { factsMode: true } : {}), remaining, failed: [], completed: 0, total: remaining.length }
}

export async function segmentInput(input: AnalysisInput, segment: AnalysisSegment): Promise<AnalysisInput> {
  if (!Number.isInteger(segment.part) || !Number.isInteger(segment.page) || !Number.isInteger(segment.tile) || segment.tile < -1 || segment.tile > 3) throw Error('INVALID_SEGMENT')
  const source = input.parts[segment.part]
  if (!source) throw Error('INVALID_SEGMENT')
  const pages = source.mimeType === 'application/pdf' ? await renderPdfPages(source, 2600, segment.page) : [source]
  const page = source.mimeType === 'application/pdf' || segment.page === 1 ? pages[0] : undefined
  if (!page) throw Error('INVALID_SEGMENT')
  const bytes = Buffer.from(page.base64Data, 'base64')
  const normalized = await sharp(bytes).rotate().png().toBuffer()
  if (segment.tile === -1) return { parts: [{ mimeType: 'image/png', base64Data: normalized.toString('base64') }] }
  const { width, height } = await sharp(normalized).metadata()
  if (!width || !height) throw Error('INVALID_SEGMENT')
  const left = segment.tile % 2 === 0 ? 0 : Math.floor(width * 0.4)
  const top = segment.tile < 2 ? 0 : Math.floor(height * 0.4)
  const crop = await sharp(normalized).extract({ left, top, width: Math.min(Math.ceil(width * 0.6), width - left), height: Math.min(Math.ceil(height * 0.6), height - top) }).png().toBuffer()
  // 全体の小画像は段組みと続柄を理解する補助。詳細抽出は2枚目の拡大領域だけ。
  const overview = await sharp(normalized).resize({ width: 700, height: 700, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  const part = (buffer: Buffer): AnalysisPart => ({ mimeType: 'image/png', base64Data: buffer.toString('base64') })
  return { parts: [part(overview), part(crop)] }
}
