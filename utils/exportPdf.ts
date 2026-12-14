import { ProcessedPerson, FamilyGroup, marriageLabels, dateDisplay } from './familyDataProcessor'
import { calculateTreeLayout, Point } from './treeLayout'
import { LAYOUT_CONFIG } from '../constants/config'
import { formatKyonen } from './age'
import { planPdfPages, PdfExportOptions, DEFAULT_PDF_OPTIONS } from './pdfLayout'

// Canvasの1辺の上限。これを超えるとブラウザによっては描画が失敗する
const MAX_CANVAS_EDGE = 8000

// 家系図のPDFエクスポート。
// レイアウトエンジンで座標を計算し、SVGとして描画 → Canvasでラスタライズ →
// jsPDFで1ページに収めて出力する。日本語テキストはブラウザのフォントで
// ラスタライズされるため、PDFへのフォント埋め込みが不要になる。

const CARD_W = LAYOUT_CONFIG.cardWidth
// 生年月日・没年月日を元号と西暦の2行ずつで出すため、享年まで収まる高さにする（画面のカードと同じ並び）
const CARD_H = 128
const PADDING = 80

// PDF標準フォントは日本語を持たないため、貼り合わせ位置はASCIIで記す。
export function formatPdfTileLabel(row: number, column: number, rows: number, columns: number): string {
  return `Page ${row * columns + column + 1}/${rows * columns} | Row ${row + 1}/${rows} | Column ${column + 1}/${columns}`
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// 見出し（案件名）の文字サイズ。幅の見積もりと描画で同じ値を使う
const TITLE_FONT_SIZE = 20

/**
 * 見出しの幅の見積もり。SVGは描く前に文字幅を測れないため、全角は1文字＝文字サイズ、
 * 半角は0.6倍で見積もる（太字の分を少し足す）。
 * 図の幅に見出しを含めないと、人数の少ない家系図で長い案件名が右端で切れる。
 */
export function estimateTitleWidth(text: string): number {
  let width = 0
  for (const char of text) width += char.charCodeAt(0) > 0xff ? 1 : 0.6
  return Math.ceil(width * TITLE_FONT_SIZE * 1.05)
}

// 夫婦の線に添える婚姻日・離婚日。画面と同じく、夫婦の中央の真下（カードのすぐ下）に置く
const MARRIAGE_LABEL_FONT_SIZE = 10
const MARRIAGE_LABEL_LINE_HEIGHT = 13
const MARRIAGE_LABEL_GAP = 4
const MARRIAGE_LABEL_PAD = 3

/** 婚姻日の表記の位置と大きさ。寸法の見積もり（measureTreePdf）と描画で同じものを使う */
function marriageLabelBox(family: FamilyGroup, positions: Map<string, Point>) {
  if (family.parents.length !== 2) return null
  const labels = marriageLabels(family)
  if (labels.length === 0) return null
  const [p1, p2] = family.parents.map(p => positions.get(p.id))
  if (!p1 || !p2) return null
  let longest = 0
  for (const label of labels) {
    let width = 0
    for (const char of label) width += char.charCodeAt(0) > 0xff ? 1 : 0.6
    longest = Math.max(longest, width)
  }
  const width = Math.ceil(longest * MARRIAGE_LABEL_FONT_SIZE) + MARRIAGE_LABEL_PAD * 2
  const height = labels.length * MARRIAGE_LABEL_LINE_HEIGHT + MARRIAGE_LABEL_PAD * 2
  const centerX = (p1.x + p2.x) / 2
  const top = Math.max(p1.y, p2.y) + CARD_H / 2 + MARRIAGE_LABEL_GAP
  return { labels, left: centerX - width / 2, top, width, height, centerX }
}

interface TreeGeometry {
  svg: string
  width: number
  height: number
}

/** 予告と実際のPDFで同じ配置・余白・見出し寸法を使う。 */
export function measureTreePdf(persons: ProcessedPerson[], families: FamilyGroup[], projectName = '') {
  const getGenerationY = (generation: number) =>
    LAYOUT_CONFIG.initialY + (generation - 1) * LAYOUT_CONFIG.generationSpacing
  const positions = calculateTreeLayout(persons, families, getGenerationY)

  // 座標はカード中心。全体の範囲を求めて原点を左上に平行移動する
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  positions.forEach(pos => {
    minX = Math.min(minX, pos.x - CARD_W / 2)
    maxX = Math.max(maxX, pos.x + CARD_W / 2)
    minY = Math.min(minY, pos.y - CARD_H / 2)
    maxY = Math.max(maxY, pos.y + CARD_H / 2)
  })
  // 婚姻日の表記も図の範囲に含める。いちばん下の世代の夫婦では、カードの下端より下に出るため、
  // 含めないと余白（無描画の保証領域）に描いてしまい、分割の白紙判定や切り出しと食い違う
  families.forEach(family => {
    const box = marriageLabelBox(family, positions)
    if (!box) return
    minX = Math.min(minX, box.left)
    maxX = Math.max(maxX, box.left + box.width)
    maxY = Math.max(maxY, box.top + box.height)
  })
  if (!Number.isFinite(minX)) {
    minX = 0; maxX = 400; minY = 0; maxY = 300
  }

  const titleHeight = 48
  const offsetX = PADDING - minX
  const offsetY = PADDING + titleHeight - minY
  // 見出しが右の余白（無描画の保証領域）に入らない幅を確保する
  const width = Math.ceil(Math.max(maxX - minX, estimateTitleWidth(projectName)) + PADDING * 2)
  const height = Math.ceil(maxY - minY + PADDING * 2 + titleHeight)

  const keepTogether = [...positions.values()].map(p => ({
    x: p.x + offsetX - CARD_W / 2 - 2, y: p.y + offsetY - CARD_H / 2 - 2,
    width: CARD_W + 4, height: CARD_H + 4,
  }))
  families.forEach(f => {
    const box = marriageLabelBox(f, positions)
    if (box) keepTogether.push({ x: box.left + offsetX - 2, y: box.top + offsetY - 2, width: box.width + 4, height: box.height + 4 })
  })
  keepTogether.push({ x: PADDING, y: PADDING - 48, width: estimateTitleWidth(projectName), height: 48 })
  return { positions, offsetX, offsetY, width, height, trailingPadding: PADDING - 2, keepTogether }
}

/** 家系図全体をSVG文字列として組み立てる（純関数） */
export function buildTreeSvg(
  persons: ProcessedPerson[],
  families: FamilyGroup[],
  projectName: string,
  now: Date = new Date()
): TreeGeometry {
  const { positions, offsetX, offsetY, width, height } = measureTreePdf(persons, families, projectName)
  const at = (pos: Point): Point => ({ x: pos.x + offsetX, y: pos.y + offsetY })

  const parts: string[] = []

  // 関係線（結婚: 赤二重線 / 離婚: 破線 / 親子: グレーのL字線 / 養子: 破線）
  families.forEach(family => {
    const parentPositions = family.parents
      .map(p => positions.get(p.id))
      .filter((p): p is Point => p !== undefined)
      .map(at)

    if (parentPositions.length === 2) {
      const [p1, p2] = parentPositions
      const dash = family.divorceDate ? ' stroke-dasharray="6 4"' : ''
      parts.push(
        `<line x1="${p1.x}" y1="${p1.y - 2}" x2="${p2.x}" y2="${p2.y - 2}" stroke="#688b7e" stroke-width="1.5" opacity="0.8"${dash}/>`,
        `<line x1="${p1.x}" y1="${p1.y + 2}" x2="${p2.x}" y2="${p2.y + 2}" stroke="#688b7e" stroke-width="1.5" opacity="0.8"${dash}/>`
      )
    }

    if (parentPositions.length > 0 && family.children.length > 0) {
      const centerX = parentPositions.reduce((sum, p) => sum + p.x, 0) / parentPositions.length
      const centerY = parentPositions.reduce((sum, p) => sum + p.y, 0) / parentPositions.length
      const dash = family.relationType === 'adoption' ? ' stroke-dasharray="5 4"' : ''

      family.children.forEach(child => {
        const childPos = positions.get(child.id)
        if (!childPos) return
        const c = at(childPos)
        const midY = (centerY + c.y - CARD_H / 2) / 2
        parts.push(
          `<path d="M ${centerX} ${centerY} L ${centerX} ${midY} L ${c.x} ${midY} L ${c.x} ${c.y - CARD_H / 2}" stroke="#687a75" stroke-width="1.5" fill="none" opacity="0.7"${dash}/>`
        )
      })
    }
  })

  // 婚姻日・離婚日（線の上に重ねるため、関係線のあと・カードの前に描く）
  families.forEach(family => {
    const box = marriageLabelBox(family, positions)
    if (!box) return
    const left = box.left + offsetX
    const top = box.top + offsetY
    parts.push(
      `<rect x="${left}" y="${top}" width="${box.width}" height="${box.height}" rx="3" fill="#ffffff" stroke="#d7e1dc"/>`
    )
    box.labels.forEach((label, index) => {
      const baseline = top + MARRIAGE_LABEL_PAD + (index + 1) * MARRIAGE_LABEL_LINE_HEIGHT - 3
      parts.push(
        `<text data-marriage-label="true" x="${box.centerX + offsetX}" y="${baseline}" font-size="${MARRIAGE_LABEL_FONT_SIZE}" text-anchor="middle" fill="#4b5563">${escapeXml(label)}</text>`
      )
    })
  })

  // 人物カード
  persons.forEach(person => {
    const pos = positions.get(person.id)
    if (!pos) return
    const { x, y } = at(pos)
    const left = x - CARD_W / 2
    const top = y - CARD_H / 2

    const fill = '#ffffff'
    const age = formatKyonen(person.birth?.date, person.death?.date)

    parts.push(
      `<rect x="${left}" y="${top}" width="${CARD_W}" height="${CARD_H}" rx="8" fill="${fill}" stroke="#d7e1dc"/>`,
      `<text x="${left + 12}" y="${top + 24}" font-size="13" font-weight="bold" fill="#172e2b">${escapeXml(person.displayName)}</text>`
    )
    // 元号と西暦の両方（画面のカードと同じく、元号の下に西暦を小さく）
    let lineY = top + 44
    for (const [mark, field] of [['生', person.birth], ['没', person.death]] as const) {
      const { wareki, western } = dateDisplay(field?.date, field?.original_date)
      if (!wareki && !western) continue
      parts.push(
        `<text x="${left + 12}" y="${lineY}" font-size="10" fill="#4b5563">${mark} ${escapeXml(wareki ?? western ?? '')}</text>`
      )
      lineY += 14
      if (wareki && western) {
        parts.push(
          `<text x="${left + 22}" y="${lineY - 1}" font-size="9" fill="#687a75">${escapeXml(western)}</text>`
        )
        lineY += 14
      }
    }
    if (age) {
      parts.push(
        `<text x="${left + 12}" y="${lineY}" font-size="10" fill="#687a75">${escapeXml(age)}</text>`
      )
    }
  })

  const svg =
    // 書体は全体に指定する。以前は人物・線の部分だけに付けており、見出し（案件名）と作成日が
    // ブラウザ既定の書体で描かれ、見出しの幅の見積もり（estimateTitleWidth）とも合わなかった
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="'Hiragino Sans','Yu Gothic',Meiryo,sans-serif">` +
    `<rect width="${width}" height="${height}" fill="#ffffff"/>` +
    `<text x="${PADDING}" y="${PADDING - 24}" font-size="${TITLE_FONT_SIZE}" font-weight="bold" fill="#172e2b">${escapeXml(projectName)}</text>` +
    `<text x="${PADDING}" y="${PADDING - 4}" font-size="11" fill="#687a75">作成日: ${now.toLocaleDateString('ja-JP')}</text>` +
    `<g>${parts.join('')}</g>` +
    `</svg>`

  return { svg, width, height }
}

/** SVG文字列をCanvasへラスタライズする（ブラウザ専用）。分割出力のため切り出せる形で返す */
async function rasterizeSvg(
  svg: string,
  width: number,
  height: number,
  scale: number
): Promise<HTMLCanvasElement> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('SVGの描画に失敗しました'))
      img.src = url
    })

    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvasの初期化に失敗しました')
    ctx.scale(scale, scale)
    ctx.drawImage(image, 0, 0)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** ラスタライズ済みCanvasから1ページ分の領域を切り出す */
function cropToDataUrl(
  source: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): string {
  // 端のページは残り幅しかないため、はみ出さないよう実際に取れる範囲に丸める
  const width = Math.max(1, Math.min(sw, source.width - sx))
  const height = Math.max(1, Math.min(sh, source.height - sy))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvasの初期化に失敗しました')
  // 余白が透明のままだとPDF上で黒く出るため、白で塗ってから描く
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(source, sx, sy, width, height, 0, 0, width, height)
  return canvas.toDataURL('image/png')
}

/**
 * 家系図をPDFとしてダウンロードする。
 *
 * 1枚に収める（fit）か、読める大きさを保って分割する（tile）かを選べる。
 * 分割時はラスタライズ済みの画像をページ単位で切り出して貼る。
 */
export async function exportTreePdf(
  persons: ProcessedPerson[],
  families: FamilyGroup[],
  projectName: string,
  baseName: string,
  options: PdfExportOptions = DEFAULT_PDF_OPTIONS
): Promise<void> {
  const { svg, width, height } = buildTreeSvg(persons, families, projectName)
  const plan = planPdfPages(measureTreePdf(persons, families, projectName), options)

  // 印刷解像度を確保しつつ、Canvasの上限（辺の長さ）を超えない範囲に抑える。
  // planのscaleはpt単位の配置倍率なので、描画解像度はその2倍を上限に取る
  const rasterScale = Math.min(2, MAX_CANVAS_EDGE / Math.max(width, height))
  const canvas = await rasterizeSvg(svg, width, height, rasterScale)

  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({
    orientation: plan.orientation,
    unit: 'pt',
    format: options.paperSize,
    // PNGを非圧縮RGBとして埋め込むと数十MBになる。文字を劣化させず圧縮する。
    compress: true,
  })
  const margin = Math.max(0, options.margin)

  if (plan.pageCount === 1) {
    const drawWidth = width * plan.scale
    const drawHeight = height * plan.scale
    // 1枚に収める場合は中央に置く。分割で1枚に収まった場合は、予告と複数枚の
    // ときと同じく左上の余白位置に置く（中央に置くと予告と食い違い、末尾の余白を
    // 除いて収めた図が、はみ出した分だけ余白に食い込む）
    const centered = options.mode === 'fit'
    pdf.addImage(
      canvas.toDataURL('image/png'),
      'PNG',
      centered ? (plan.pageWidth - drawWidth) / 2 : margin,
      centered ? (plan.pageHeight - drawHeight) / 2 : margin,
      drawWidth,
      drawHeight
    )
    pdf.save(`${baseName}.pdf`)
    return
  }

  // 分割出力。ptでのページ領域を、ラスタ画像上の画素領域に読み替えて切り出す
  const pxPerPt = rasterScale / plan.scale

  for (let row = 0; row < plan.rows; row++) {
    for (let column = 0; column < plan.columns; column++) {
      if (row > 0 || column > 0) pdf.addPage(options.paperSize, plan.orientation)

      const sx = Math.floor(plan.xBreaks[column] * pxPerPt)
      const sy = Math.floor(plan.yBreaks[row] * pxPerPt)
      const sw = Math.ceil(plan.xBreaks[column + 1] * pxPerPt) - sx
      const sh = Math.ceil(plan.yBreaks[row + 1] * pxPerPt) - sy
      if (sx >= canvas.width || sy >= canvas.height) continue

      const actualWidthPx = Math.min(sw, canvas.width - sx)
      const actualHeightPx = Math.min(sh, canvas.height - sy)
      pdf.addImage(
        cropToDataUrl(canvas, sx, sy, sw, sh),
        'PNG',
        margin,
        margin,
        actualWidthPx / pxPerPt,
        actualHeightPx / pxPerPt
      )

      // どの位置のページかが分からないと貼り合わせられないため、隅に位置を入れる
      pdf.setFontSize(8)
      pdf.setTextColor(150)
      pdf.text(
        formatPdfTileLabel(row, column, plan.rows, plan.columns),
        plan.pageWidth - margin,
        plan.pageHeight - margin / 2,
        { align: 'right' }
      )
    }
  }

  pdf.save(`${baseName}.pdf`)
}
