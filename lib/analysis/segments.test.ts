// @vitest-environment node
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { planSegments, segmentInput } from './segments'
it('四隅を重なり付きで読み、原本画像自体は変えない', async () => {
  const image = { mimeType: 'image/png', base64Data: (await sharp({ create: { width: 1000, height: 800, channels: 3, background: '#fff' } }).png().toBuffer()).toString('base64') }
  const original = image.base64Data
  const input = { parts: [image] }
  const plan = await planSegments(input)
  expect(plan.total).toBe(4)
  for (const segment of plan.remaining) {
    const result = await segmentInput(input, segment)
    expect(result.parts).toHaveLength(2)
    const crop = await sharp(Buffer.from(result.parts[1].base64Data, 'base64')).metadata()
    expect([crop.width, crop.height]).toEqual([600,480])
  }
  expect(image.base64Data).toBe(original)
  await expect(segmentInput(input, { part: 0, page: 2, tile: 0 })).rejects.toThrow('INVALID_SEGMENT')
  await expect(planSegments({ parts: Array(21).fill(image) })).rejects.toThrow('PDF_PAGE_LIMIT')
})
