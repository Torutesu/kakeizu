import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ upload: vi.fn(), analyze: vi.fn() }))
vi.mock('../lib/db/kosekiFiles', () => ({ uploadKosekiFile: mocks.upload, newDocumentGroupId: () => crypto.randomUUID() }))
vi.mock('../lib/gemini', () => ({ analyzeStoredKoseki: mocks.analyze }))
import { KosekiUploadDialog } from './KosekiUploadDialog'

beforeEach(() => vi.clearAllMocks())
it('40件を先に保存し、途中の1件が失敗しても後続を取り込み、失敗分だけ再開する', async () => {
  const events: string[] = []
  let fail = true
  mocks.upload.mockImplementation(async (_org, _project, file: File) => { events.push('upload'); return { id: file.name } })
  mocks.analyze.mockImplementation(async (_project, id: string) => {
    events.push('analyze')
    if (id === 'sample-15.pdf' && fail) return { success: false, error: '模擬タイムアウト' }
    return { success: true, data: { people: [], families: [] } }
  })
  const extracted = vi.fn()
  render(<KosekiUploadDialog orgId="org" projectId="project" isOpen onClose={() => {}} onFilesChanged={() => {}} onDataExtracted={extracted} />)
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: Array.from({ length: 40 }, (_, i) => new File(['%PDF-1.7 sample'], `sample-${i}.pdf`, { type: 'application/pdf' })) } })
  fireEvent.click(document.querySelector('[data-process-koseki]')!)
  await waitFor(() => expect((document.querySelector('[data-process-koseki]') as HTMLButtonElement).disabled).toBe(false), { timeout: 5000 })
  expect(events.slice(0, 40)).toEqual(Array(40).fill('upload'))
  expect(mocks.upload).toHaveBeenCalledTimes(40)
  expect(mocks.analyze).toHaveBeenCalledTimes(40)
  expect(extracted).toHaveBeenCalledTimes(39)
  fail = false
  fireEvent.click(document.querySelector('[data-process-koseki]')!)
  await waitFor(() => expect(extracted).toHaveBeenCalledTimes(40))
  expect(mocks.upload).toHaveBeenCalledTimes(40)
  expect(mocks.analyze).toHaveBeenCalledTimes(41)
})
