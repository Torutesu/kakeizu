// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { planSegments, planPageRecovery, planRuledRecovery, segmentInput } from './segments'
afterEach(() => vi.unstubAllEnvs())
it('新規の計画だけに罫線回復を持たせ、検出できなければ同じ全体を再送しない', async () => {
  const make = async (line: string) => ({ parts: [{ mimeType: 'image/png', base64Data: (await sharp(Buffer.from(`<svg width="900" height="400"><rect width="900" height="400" fill="white"/>${line}</svg>`)).png().toBuffer()).toString('base64') }] })
  const blank = await make(''), ruled = await make('<path d="M450 0V400" stroke="black" stroke-width="3"/>')
  const segment = { part: 0, page: 1, tile: -1, layout: 'plan-ruled' as const }
  expect(await planSegments(ruled, true)).toMatchObject({ ruledRecovery: true, parallelWholePages: true, total: 1 })
  expect((await planSegments(ruled, true)).remaining).toEqual([{ part: 0, page: 1, tile: -1, layout: 'identity-panel', format: 'compact' }])
  expect(await planRuledRecovery(ruled, segment)).toEqual([{ part: 0, page: 1, tile: -1, layout: 'ruled' }])
  expect(await planRuledRecovery(blank, segment)).toEqual([0, 1, 2, 3].map(tile => ({ part: 0, page: 1, tile })))
  await expect(segmentInput(ruled, segment)).rejects.toThrow('INVALID_SEGMENT')
})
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

it('横長は縦分割を選び、上下の記載と横方向の全範囲を重ねて保持する', async () => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', 'true')
  // 横位置を画素値にし、切り出し寸法だけでなく端と重なりも検査する。
  const pixels = Buffer.alloc(1000 * 800 * 3)
  for (let y=0;y<800;y++) for (let x=0;x<1000;x++) pixels.fill(Math.floor(x/4), (y*1000+x)*3, (y*1000+x+1)*3)
  const image = { mimeType: 'image/png', base64Data: (await sharp(pixels,{raw:{width:1000,height:800,channels:3}}).png().toBuffer()).toString('base64') }
  const input = { parts: [image] }
  const plan = await planPageRecovery(input, {part:0,page:1,tile:-1})
  expect(plan.map(s=>s.layout)).toEqual(Array(4).fill('columns'))
  for (const segment of plan) {
    const result = await segmentInput(input, segment)
    const crop = await sharp(Buffer.from(result.parts[1].base64Data,'base64')).raw().toBuffer({resolveWithObject:true})
    expect([crop.info.width,crop.info.height]).toEqual([400,800])
    expect(crop.data[0]).toBe(segment.tile*50)
    expect(crop.data[(400*800-1)*3]).toBe(segment.tile*50+99)
  }
  const portrait = { mimeType:'image/png', base64Data:(await sharp({create:{width:800,height:1000,channels:3,background:'#fff'}}).png().toBuffer()).toString('base64') }
  expect((await planPageRecovery({parts:[portrait]}, {part:0,page:1,tile:-1})).every(s=>s.layout===undefined)).toBe(true)
})

it('明示しなければ従来の分割を維持し、画像の展開を追加しない', async () => {
  vi.stubEnv('KOSEKI_COLUMN_RECOVERY', '')
  expect(await planPageRecovery({parts:[]}, {part:0,page:1,tile:-1})).toEqual([0,1,2,3].map(tile=>({part:0,page:1,tile})))
})
