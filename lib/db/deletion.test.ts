import { describe, it, expect, vi, beforeEach } from 'vitest'

// 戸籍の原本（ストレージの実体）を消す順序と、消せなかったときの扱いを確かめる。
// 実体より先に行を消すと、実体を消す権限の判定材料が無くなり、原本が誰にも消せないまま残る
const calls: string[] = []
const state = {
  files: [{ storage_path: 'org/p/a.pdf' }, { storage_path: 'org/p/b.pdf' }] as Array<{ storage_path: string }>,
  storageError: null as null | { message: string },
  deletedRows: [{ id: 'f1' }] as Array<{ id: string }>,
}

vi.mock('../supabase/client', () => ({
  getSupabaseBrowserClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: async () => {
          calls.push(`list:${table}`)
          return { data: state.files, error: null }
        },
      }),
      delete: () => ({
        eq: () => {
          calls.push(`delete:${table}`)
          const done = { data: null, error: null }
          return Object.assign(Promise.resolve(done), {
            select: async () => ({ data: state.deletedRows, error: null }),
          })
        },
      }),
    }),
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          calls.push(`remove:${paths.join(',')}`)
          return { data: state.storageError ? null : paths.map(name => ({ name })), error: state.storageError }
        },
      }),
    },
  }),
}))

import { deleteProject } from './projects'
import { deleteKosekiFile, KosekiFile } from './kosekiFiles'

beforeEach(() => {
  calls.length = 0
  state.files = [{ storage_path: 'org/p/a.pdf' }, { storage_path: 'org/p/b.pdf' }]
  state.storageError = null
  state.deletedRows = [{ id: 'f1' }]
})

const project = { id: 'p', orgId: 'org', name: '案件', clientName: null, createdAt: '', updatedAt: '' }
const file = { id: 'f1', storagePath: 'org/p/a.pdf' } as KosekiFile

describe('案件の削除', () => {
  it('戸籍の原本を先に消してから案件を消す', async () => {
    await deleteProject(project)
    expect(calls).toEqual(['list:koseki_files', 'remove:org/p/a.pdf,org/p/b.pdf', 'delete:projects'])
  })

  it('原本を消せなかったら案件は消さない（原本だけが残って消せなくなるため）', async () => {
    state.storageError = { message: 'denied' }
    await expect(deleteProject(project)).rejects.toThrow('原本を削除できません')
    expect(calls).not.toContain('delete:projects')
  })
})

describe('戸籍ファイルの削除', () => {
  it('実体を消せなかったら行は残す', async () => {
    state.storageError = { message: 'denied' }
    await expect(deleteKosekiFile('org', file)).rejects.toThrow()
    expect(calls).not.toContain('delete:koseki_files')
  })

  it('権限で拒まれて行が消えなかったら、削除できたことにしない', async () => {
    state.deletedRows = []
    await expect(deleteKosekiFile('org', file)).rejects.toThrow('削除する権限がないか')
  })
})
