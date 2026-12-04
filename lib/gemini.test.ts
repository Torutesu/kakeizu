import { afterEach, expect, it, vi } from 'vitest'
import { analyzeStoredKoseki } from './gemini'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
it('202の後はGETで待ち、保存済み結果と出典を取り込む（POSTを繰り返さない）', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 202 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, fileIds: ['f'], data: { people: [{ id: 'p' }], families: [] } })))
  vi.stubGlobal('fetch', fetcher)
  const pending = analyzeStoredKoseki('project', 'f')
  await vi.advanceTimersByTimeAsync(3000)
  const result = await pending
  expect(result.data?.people[0].source_file_ids).toEqual(['f'])
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls[1][1]).toEqual({ cache: 'no-store' })
})
it('通信の例外本文を画面やログへ漏らさず再開を案内する', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('SECRET_KOSEKI')))
  const result = await analyzeStoredKoseki('project', 'f')
  expect(result.error).not.toContain('SECRET_KOSEKI')
  expect(result.error).toContain('再開')
})
it('分割の継続では強制再解析を外し、部分結果も出典付きで返す', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{"continue":true}', { status: 202 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, error: '部分失敗', fileIds: ['f'], data: { people: [{ id: 'p', source_file_ids: ['f'], source_pages: [{ fileId: 'f', page: 2 }] }], families: [] } }), { status: 422 }))
  vi.stubGlobal('fetch', fetcher)
  const result = await analyzeStoredKoseki('project', 'f', { force: true })
  expect(JSON.parse(fetcher.mock.calls[1][1].body).force).toBe(false)
  expect(result.success).toBe(false)
  expect(result.data?.people[0].source_pages).toEqual([{ fileId: 'f', page: 2 }])
})
it('回数制限は緩めず、指定された待ち時間後に続ける', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '10' } }))
    .mockResolvedValueOnce(new Response('{"success":true,"data":{"people":[],"families":[]}}'))
  vi.stubGlobal('fetch', fetcher)
  const pending = analyzeStoredKoseki('project', 'f')
  await vi.advanceTimersByTimeAsync(9000)
  expect(fetcher).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect((await pending).success).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(2)
})
