// @vitest-environment node
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { splitRuledColumns } from './personColumns'

async function page(lines: string) {
  const buffer = await sharp(Buffer.from(`<svg width="900" height="400"><rect width="900" height="400" fill="white"/>${lines}</svg>`)).png().toBuffer()
  return { parts: [{ mimeType: 'image/png', base64Data: buffer.toString('base64') }] }
}
it('罫線がない・短い場合は原本を変えない', async () => {
  for (const line of ['', '<path d="M450 100V300" stroke="black" stroke-width="3"/>']) {
    const input = await page(line)
    expect(await splitRuledColumns(input)).toEqual({ input, columns: 1 })
  }
})
it('傾いた罫線を検出し、細かい欄は最大4領域へまとめる', async () => {
  const tilted = await splitRuledColumns(await page('<path d="M446 0L454 400" stroke="black" stroke-width="3"/>'))
  expect(tilted.columns).toBe(2)
  const dense = await splitRuledColumns(await page(Array.from({ length: 8 }, (_, i) => `<path d="M${100 + i * 100} 0V400" stroke="black" stroke-width="3"/>`).join('')))
  expect(dense.columns).toBeGreaterThan(1)
  expect(dense.columns).toBeLessThanOrEqual(4)
})
it('十分長い罫線では全範囲を右から順に残す', async () => {
  const input = await page('<rect x="0" y="0" width="450" height="400" fill="#ffcccc"/><path d="M450 0V400" stroke="black" stroke-width="3"/>')
  const result = await splitRuledColumns(input)
  expect(result.columns).toBe(2)
  const panels = await Promise.all(result.input.parts.map(p => sharp(Buffer.from(p.base64Data, 'base64')).raw().toBuffer({ resolveWithObject: true })))
  expect(panels.every(p => p.info.height === 400)).toBe(true)
  expect(panels.reduce((sum, p) => sum + p.info.width, 0)).toBeGreaterThanOrEqual(900)
  expect([...panels[1].data.subarray(0, 3)]).toEqual([255, 204, 204])
})
