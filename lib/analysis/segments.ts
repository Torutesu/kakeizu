import '../server-guard'
import sharp from 'sharp'
import { renderPdfPages, countPdfPages, MAX_RENDERED_PAGES } from './pdfPreprocess'
import type { AnalysisInput, AnalysisPart } from './types'
import { splitRuledColumns } from './personColumns'

export interface AnalysisSegment { part: number; page: number; tile: number; layout?: 'columns' | 'ruled' | 'plan-ruled' | 'identity-panel'; format?: 'compact' }
export interface SegmentProgress { planning?: boolean; recovery?: AnalysisSegment; factsMode?: boolean; parallelWholePages?: boolean; ruledRecovery?: boolean; remaining: AnalysisSegment[]; failed: AnalysisSegment[]; completed: number; total: number }

/** 時間切れのページだけを調べ、全欄を1呼出しで読める場合は4回の再送を避ける。 */
export async function planRuledRecovery(input: AnalysisInput, segment: AnalysisSegment): Promise<AnalysisSegment[]> {
  const whole = { part: segment.part, page: segment.page, tile: -1 }
  const split = await splitRuledColumns(await segmentInput(input, whole))
  return split.columns > 1 ? [{ ...whole, layout: 'ruled' }] : [0, 1, 2, 3].map(tile => ({ ...whole, tile }))
}

/** 縦分割は実資料で日付の揺れ・重複が残ったため、比較検証で明示した場合だけ使う。 */
export async function planPageRecovery(input: AnalysisInput, segment: AnalysisSegment): Promise<AnalysisSegment[]> {
  const tiles = [0, 1, 2, 3].map(tile => ({ part: segment.part, page: segment.page, tile }))
  if (process.env.KOSEKI_COLUMN_RECOVERY !== 'true') return tiles
  const source=input.parts[segment.part]
  if (!source) throw Error('INVALID_SEGMENT')
  const page=source.mimeType==='application/pdf' ? (await renderPdfPages(source,600,segment.page))[0] : source
  const {width,height}=await sharp(Buffer.from(page.base64Data,'base64')).rotate().toBuffer({resolveWithObject:true}).then(result=>result.info)
  return tiles.map(tile => ({ ...tile, ...(width > height ? { layout: 'columns' as const } : {}) }))
}

/** 原本は保管したまま、読取対象を重なり付きの領域へ分ける。別会社のOCRは使わない。 */
export async function planSegments(input: AnalysisInput, pagesOnly = false): Promise<SegmentProgress> {
  const remaining: AnalysisSegment[] = []
  for (let part = 0; part < input.parts.length; part++) {
    const source = input.parts[part]
    const count = source.mimeType === 'application/pdf' ? await countPdfPages(source) : 1
    if (remaining.length / (pagesOnly ? 1 : 4) + count > MAX_RENDERED_PAGES) throw Error('PDF_PAGE_LIMIT')
    // 読取方法を計画へ保存し、既存ジョブの再開では従来の方法を維持する。
    for (let page = 1; page <= count; page++) for (let tile = pagesOnly ? -1 : 0; tile < (pagesOnly ? 0 : 4); tile++) remaining.push({ part, page, tile, ...(pagesOnly ? { layout: 'identity-panel' as const, format: 'compact' as const } : {}) })
  }
  return { ...(pagesOnly ? { factsMode: true, parallelWholePages: true, ruledRecovery: true } : {}), remaining, failed: [], completed: 0, total: remaining.length }
}

export async function segmentInput(input: AnalysisInput, segment: AnalysisSegment): Promise<AnalysisInput> {
  if (segment.layout === 'plan-ruled') throw Error('INVALID_SEGMENT')
  if (!Number.isInteger(segment.part) || !Number.isInteger(segment.page) || !Number.isInteger(segment.tile) || segment.tile < -1 || segment.tile > 3) throw Error('INVALID_SEGMENT')
  const source = input.parts[segment.part]
  if (!source) throw Error('INVALID_SEGMENT')
  // 分割後の文字を読める解像度にする。全体を縮小してから切り出すだけでは文字の画素は増えない。
  const pages = source.mimeType === 'application/pdf' ? await renderPdfPages(source, segment.layout === 'columns' || segment.layout === 'identity-panel' ? 4200 : 2600, segment.page) : [source]
  const page = source.mimeType === 'application/pdf' || segment.page === 1 ? pages[0] : undefined
  if (!page) throw Error('INVALID_SEGMENT')
  const bytes = Buffer.from(page.base64Data, 'base64')
  const normalized = await sharp(bytes).rotate().png().toBuffer()
  if (segment.tile === -1) return { parts: [{ mimeType: 'image/png', base64Data: normalized.toString('base64') }] }
  const { width, height } = await sharp(normalized).metadata()
  if (!width || !height) throw Error('INVALID_SEGMENT')
  // 縦書きの欄は上の身分事項と下の氏名を一緒に読む。既存ジョブの四隅分割は再開時にも維持する。
  const columns = segment.layout === 'columns'
  const left = columns ? Math.floor(width * segment.tile * 0.2) : segment.tile % 2 === 0 ? 0 : Math.floor(width * 0.4)
  const top = columns || segment.tile < 2 ? 0 : Math.floor(height * 0.4)
  const crop = await sharp(normalized).extract({ left, top, width: Math.min(Math.ceil(width * (columns ? 0.4 : 0.6)), width - left), height: columns ? height : Math.min(Math.ceil(height * 0.6), height - top) })
    .resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  // 全体の小画像は段組みと続柄を理解する補助。詳細抽出は2枚目の拡大領域だけ。
  const overview = await sharp(normalized).resize({ width: 700, height: 700, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  const part = (buffer: Buffer): AnalysisPart => ({ mimeType: 'image/png', base64Data: buffer.toString('base64') })
  return { parts: [part(overview), part(crop)] }
}
