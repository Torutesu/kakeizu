// @vitest-environment node
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { identityPanel } from './identityPanel'

async function sample(width: number, height: number, rule: boolean) {
  const bytes = await sharp(Buffer.from(`<svg width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/>${rule ? `<path d="M0 ${height * .6} H${width}" stroke="black" stroke-width="${Math.max(2, width / 400)}"/>` : ''}<rect x="20" y="${height - 20}" width="12" height="12" fill="red"/><rect x="${width - 30}" y="${height - 20}" width="12" height="12" fill="blue"/></svg>`)).png().toBuffer()
  return { parts: [{ mimeType: 'image/png', base64Data: bytes.toString('base64') }] }
}

it('縦長や罫線のない様式には拡大領域を推測して加えない', async () => {
  for (const input of [await sample(200, 120, false), await sample(120, 200, true)]) {
    const result = await identityPanel(input)
    expect(result.enhanced).toBe(false)
    expect(result.input.parts).toHaveLength(1)
    const pixels = async (base64: string) => sharp(Buffer.from(base64, 'base64')).removeAlpha().raw().toBuffer()
    expect(await pixels(result.input.parts[0].base64Data)).toEqual(await pixels(input.parts[0].base64Data))
  }
})

it('原本全体を保持し、下段を右・左の順で重ねて残す', async () => {
  const input = await sample(200, 120, true), result = await identityPanel(input)
  expect(result.enhanced).toBe(true)
  expect(result.input.parts).toHaveLength(3)
  const source = await sharp(Buffer.from(input.parts[0].base64Data, 'base64')).removeAlpha().raw().toBuffer()
  const whole = await sharp(Buffer.from(result.input.parts[0].base64Data, 'base64')).removeAlpha().raw().toBuffer()
  expect(whole).toEqual(source)
  for (const [index, left] of [90, 0].entries()) {
    const { data, info } = await sharp(Buffer.from(result.input.parts[index + 1].base64Data, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const top = 120 - info.height
    expect(info.width).toBe(110)
    expect(top).toBeLessThan(72)
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const offset = ((y + top) * 200 + x + left) * 3
      expect(data.subarray((y * info.width + x) * 3, (y * info.width + x + 1) * 3)).toEqual(source.subarray(offset, offset + 3))
    }
  }
})

it('全体だけ2600pxへ縮小し、補助画像は高解像度の画素から切り出す', async () => {
  const detail = await sample(4200, 2600, true)
  const result = await identityPanel(detail)
  const whole = await sharp(Buffer.from(result.input.parts[0].base64Data, 'base64')).metadata()
  const crop = await sharp(Buffer.from(result.input.parts[1].base64Data, 'base64')).metadata()
  expect(whole.width).toBe(2600)
  expect(crop.width).toBe(2310)
  expect(crop.height).toBeGreaterThan(1100)
})

it('スキャンで少し傾いた薄い横罫線も検出し、短い横画では検出しない', async () => {
  for (const [end, expected] of [[1200, true], [250, false]] as const) {
    const bytes = await sharp(Buffer.from(`<svg width="1200" height="800"><rect width="100%" height="100%" fill="white"/><path d="M0 486 L${end} ${486 - end * .01}" stroke="rgb(150,150,150)" stroke-width="3"/></svg>`)).png().toBuffer()
    expect((await identityPanel({ parts: [{ mimeType: 'image/png', base64Data: bytes.toString('base64') }] })).enhanced).toBe(expected)
  }
})
