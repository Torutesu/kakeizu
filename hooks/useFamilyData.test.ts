import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useFamilyData } from './useFamilyData'
import { FamilyTreeData } from '../utils/familyDataProcessor'

// DBアクセス層をモックする（Supabaseへの実接続なしでフックのロジックを検証する）
vi.mock('../lib/db/trees', () => ({
  loadTreeRevision: vi.fn(),
  saveTreeRevision: vi.fn(),
}))
vi.mock('../lib/db/projects', () => ({
  fetchCanEditProject: vi.fn(),
}))
// リアルタイム購読はSupabaseへの接続を伴うため、購読解除だけを返すダミーにする
vi.mock('../lib/db/treeRealtime', () => ({
  subscribeTreeRevision: vi.fn(() => () => {}),
}))
// 未保存分の持ち越しを利用者ごとに分けるため、フックはログイン中のidを見る
vi.mock('../lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
  }),
}))

import { loadTreeRevision, saveTreeRevision } from '../lib/db/trees'
import { fetchCanEditProject } from '../lib/db/projects'
import { subscribeTreeRevision } from '../lib/db/treeRealtime'

const mockedLoad = vi.mocked(loadTreeRevision)
const mockedSave = vi.mocked(saveTreeRevision)
const mockedCanEdit = vi.mocked(fetchCanEditProject)
const mockedSubscribe = vi.mocked(subscribeTreeRevision)

const emptyData: FamilyTreeData = { people: [], families: [] }
const PROJECT_ID = 'project-1'

async function setupHook() {
  const { result } = renderHook(() => useFamilyData(PROJECT_ID))
  await waitFor(() => expect(result.current.isLoading).toBe(false))
  return result
}

beforeEach(() => {
  vi.clearAllMocks()
  // 未保存分の持ち越しは端末に残るため、テスト間で引き継がないよう消す
  // （消さないと、前のテストで加えた人物が次のテストで復元される）
  localStorage.clear()
  mockedLoad.mockResolvedValue({ data: emptyData, version: 0 })
  // 本物の saveTreeRevision と同じく、書き込んだ内容と進んだ版数を返す
  mockedSave.mockImplementation(async (_projectId, tree, _baseline, expectedVersion) => ({
    ok: true,
    version: expectedVersion + 1,
    data: tree,
    mergedRemoteChanges: false,
  }))
  mockedCanEdit.mockResolvedValue(true)
})

describe('useFamilyData', () => {
  it('人物統合を保存・再読込した後も、累積解析結果で人物と出典が巻き戻らない', async () => {
    const data: FamilyTreeData = {
      people: ['keep', 'drop'].map((id, i) => ({
        id, generation: 1, sex: 'male', name: { surname: i ? '' : '甲野', given_name: '太郎' },
        birth: { date: '1927-10-06', original_date: '昭和二年十月六日', place: null },
        death: { date: null, original_date: null, place: null }, extraction_mode: 'facts',
        source_file_ids: [id], source_pages: [{ fileId: id, page: i + 1 }],
        extracted_evidence: [`架空の関係記載${i}`],
        field_evidence: [{ id: `e${i}`, field: 'birth_date', fileId: id, page: i+1, region: { x:0,y:0,width:1,height:1 }, kind:'extraction', value:'昭和二年十月六日', uncertain:false }],
      })), families: [],
      crossCheckIssues: [{ code: 'draft_pending', severity: 'warning', message: '架空の確認事項', personIds: ['drop'] }],
    }
    mockedLoad.mockResolvedValue({ data, version: 1 })
    const first = renderHook(() => useFamilyData(PROJECT_ID))
    await waitFor(() => expect(first.result.current.isLoading).toBe(false))
    act(() => first.result.current.mergePersons('keep', 'drop'))
    expect(first.result.current.persons).toHaveLength(1)
    expect(first.result.current.exportFamilyTreeData().crossCheckIssues?.[0].personIds).toEqual(['keep'])
    act(() => first.result.current.undo())
    expect(first.result.current.persons).toHaveLength(2)
    act(() => first.result.current.redo())
    await waitFor(() => expect(first.result.current.saveStatus).toBe('saved'), { timeout: 3000 })
    expect(mockedSave).toHaveBeenCalled()
    const saved = mockedSave.mock.calls.at(-1)![1]
    expect(saved.people[0].merged_from_ids).toEqual(['drop'])
    first.unmount()
    mockedLoad.mockResolvedValue({ data: saved, version: 2 })
    const second = renderHook(() => useFamilyData(PROJECT_ID))
    await waitFor(() => expect(second.result.current.isLoading).toBe(false))
    act(() => { second.result.current.importFamilyTreeData(data) })
    expect(second.result.current.persons).toHaveLength(1)
    const exported = second.result.current.exportFamilyTreeData()
    expect(exported.people[0].field_evidence).toHaveLength(2)
    expect(exported.people[0].source_pages).toEqual([{ fileId: 'keep', page: 1 }, { fileId: 'drop', page: 2 }])
    expect(exported.people[0].extracted_evidence).toHaveLength(2)
    expect(exported.crossCheckIssues?.every(issue => issue.personIds.every(id => id === 'keep'))).toBe(true)
  })
  it('初期読み込み直後はアンドゥできない（空の状態まで戻れない）', async () => {
    const result = await setupHook()
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canEdit).toBe(true)
  })

  it('人物の追加・更新・削除がアンドゥ・リドゥできる', async () => {
    const result = await setupHook()

    act(() => {
      result.current.addPerson({ id: 'p1', name: { surname: '山田', given_name: '太郎' } })
    })
    expect(result.current.persons).toHaveLength(1)
    expect(result.current.persons[0].displayName).toBe('山田 太郎')

    act(() => {
      result.current.updatePerson('p1', { name: { surname: '山田', given_name: '次郎' } })
    })
    expect(result.current.persons[0].displayName).toBe('山田 次郎')

    act(() => { result.current.undo() })
    expect(result.current.persons[0].displayName).toBe('山田 太郎')

    act(() => { result.current.redo() })
    expect(result.current.persons[0].displayName).toBe('山田 次郎')

    act(() => { result.current.deletePerson('p1') })
    expect(result.current.persons).toHaveLength(0)

    act(() => { result.current.undo() })
    expect(result.current.persons).toHaveLength(1)
  })

  it('ドラッグ位置の確定がアンドゥで元に戻る（位置の一元管理）', async () => {
    const result = await setupHook()

    act(() => {
      result.current.addPerson({ id: 'p1' })
    })

    // ドラッグ確定時と同じ更新（位置＋世代＋手動フラグを1つのUndo単位で反映）
    act(() => {
      result.current.updatePerson('p1', { x: 500, y: 300, generation: 2, manualPosition: true })
    })
    expect(result.current.persons[0].x).toBe(500)
    expect(result.current.persons[0].manualPosition).toBe(true)

    act(() => { result.current.undo() })
    expect(result.current.persons[0].x).toBe(0)
    expect(result.current.persons[0].generation).toBe(1)
    expect(result.current.persons[0].manualPosition).toBe(false)
  })

  it('人物削除で、その人物が関わる家族関係も削除される', async () => {
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    act(() => { result.current.addPerson({ id: 'p2' }) })
    act(() => {
      result.current.addFamily({ parentIds: ['p1', 'p2'], relationType: 'blood' })
    })
    expect(result.current.families).toHaveLength(1)

    act(() => { result.current.deletePerson('p1') })
    expect(result.current.families).toHaveLength(0)
  })

  it('変更するとデバウンス後に自動保存される', async () => {
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })

    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1), { timeout: 3000 })
    const [projectId, tree, baseline, expectedVersion] = mockedSave.mock.calls[0]
    expect(projectId).toBe(PROJECT_ID)
    expect((tree as FamilyTreeData).people).toHaveLength(1)
    // 自分が触った範囲を判定するため、最後に同期した内容も渡す
    expect((baseline as FamilyTreeData).people).toHaveLength(0)
    expect(expectedVersion).toBe(0)

    await waitFor(() => expect(result.current.saveStatus).toBe('saved'))
  })

  it('保存に失敗してもエラー状態のまま編集を続けられる（要件v1.1 4.5）', async () => {
    mockedSave.mockResolvedValue({ ok: false, reason: 'failed', message: 'x' })
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(result.current.saveStatus).toBe('error'), { timeout: 3000 })

    // 競合で保存を止める仕様は無くなったため、続く変更でも保存を試みる
    const callsAfterError = mockedSave.mock.calls.length
    act(() => { result.current.addPerson({ id: 'p2' }) })
    await waitFor(() => expect(mockedSave.mock.calls.length).toBeGreaterThan(callsAfterError), {
      timeout: 3000,
    })
  })

  it('他の利用者の保存を受け取ると、自分の未保存の変更を残したまま反映する', async () => {
    const result = await setupHook()

    // 自分はp1を追加（まだ保存されていない状態で相手の保存が届く）
    act(() => { result.current.addPerson({ id: 'p1' }) })

    const onRemoteSave = mockedSubscribe.mock.calls[0][1]
    act(() => {
      onRemoteSave({
        data: {
          people: [
            {
              id: 'other',
              generation: 1,
              sex: null,
              name: { surname: '相手', given_name: 'が追加' },
              birth: { original_date: null, date: null, place: null },
              death: { original_date: null, date: null, place: null },
            },
          ],
          families: [],
        },
        version: 5,
      })
    })

    const ids = result.current.persons.map(p => p.id).sort()
    expect(ids).toEqual(['other', 'p1'])
  })

  it('通信断と端末容量不足が重なっても保持済みとせず、再送で編集を保存する', async () => {
    const result = await setupHook()
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('容量不足') })
    try {
      act(() => { result.current.addPerson({ id: 'p1' }) })
      await act(async () => { expect(await result.current.saveNow()).toBe('error') })
      expect(result.current.saveStatus).toBe('error')
      expect(mockedSave).not.toHaveBeenCalled()
      online.mockReturnValue(true)
      await act(async () => { expect(await result.current.saveNow()).toBe('saved') })
      expect(mockedSave.mock.calls[0][1].people[0].id).toBe('p1')
    } finally {
      online.mockRestore()
      write.mockRestore()
    }
  })

  it('オフラインでは送らずに端末へ持ち越し、つながったら送る', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get')
    onLine.mockReturnValue(false)

    const result = await setupHook()
    act(() => { result.current.addPerson({ id: 'p1' }) })

    await waitFor(() => expect(result.current.saveStatus).toBe('offline'), { timeout: 3000 })
    expect(mockedSave).not.toHaveBeenCalled()

    // 通信が戻ったら、持ち越していた変更を送る
    onLine.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1), { timeout: 3000 })

    onLine.mockRestore()
  })

  it('オフラインで加えた変更は、開き直しても復元される', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get')
    onLine.mockReturnValue(false)

    const first = await setupHook()
    act(() => { first.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(first.current.saveStatus).toBe('offline'), { timeout: 3000 })

    // 同じ案件を開き直す（サーバーの内容は空のまま）
    const second = await setupHook()
    expect(second.current.persons.map(p => p.id)).toEqual(['p1'])
    expect(second.current.restoredOfflineDraft).toBe(true)

    onLine.mockRestore()
  })

  it('他の利用者の変更を取り込んだあとにアンドゥしても、相手の変更は消えない', async () => {
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })

    const onRemoteSave = mockedSubscribe.mock.calls[0][1]
    act(() => {
      onRemoteSave({
        data: {
          people: [
            {
              id: 'other',
              generation: 1,
              sex: null,
              name: { surname: '相手', given_name: 'が追加' },
              birth: { original_date: null, date: null, place: null },
              death: { original_date: null, date: null, place: null },
            },
          ],
          families: [],
        },
        version: 5,
      })
    })

    // アンドゥで戻るのは自分の操作だけ。相手が追加した人物は残る
    act(() => { result.current.undo() })
    expect(result.current.persons.map(p => p.id)).toEqual(['other'])
  })

  it('同じ人物を相手があとから保存したら、アンドゥしても相手の値に戻る（自分の古い値を保存し直さない）', async () => {
    const person = (surname: string) => ({
      id: 'p1',
      generation: 1,
      sex: null,
      name: { surname, given_name: '太郎' },
      birth: { original_date: null, date: null, place: null },
      death: { original_date: null, date: null, place: null },
    })
    mockedLoad.mockResolvedValue({ data: { people: [person('初期')], families: [] }, version: 1 })
    const result = await setupHook()

    // 自分が直して保存する
    act(() => { result.current.updatePerson('p1', { name: { surname: '自分', given_name: '太郎' } }) })
    await waitFor(() => expect(result.current.savedVersion).toBe(2), { timeout: 3000 })

    // そのあと相手が同じ人物を直して保存した（あとから保存した相手が正）
    const onRemoteSave = mockedSubscribe.mock.calls.at(-1)![1]
    act(() => { onRemoteSave({ data: { people: [person('相手')], families: [] }, version: 3 }) })
    expect(result.current.persons[0].name.surname).toBe('相手')

    // 自分の操作を戻しても、相手より前の値（初期）へは戻さない。戻すと、それが保存されて相手の作業が消える
    act(() => { result.current.undo() })
    expect(result.current.persons[0].name.surname).toBe('相手')
  })

  it('確認を待つ間に他の人の保存が届いても、待っていた操作は最新の状態に重ねる（相手の編集を消さない）', async () => {
    const person = (id: string, surname: string) => ({
      id,
      generation: 1,
      sex: null,
      name: { surname, given_name: '太郎' },
      birth: { original_date: null, date: null, place: null },
      death: { original_date: null, date: null, place: null },
    })
    mockedLoad.mockResolvedValue({ data: { people: [person('a', '甲野'), person('b', '乙野')], families: [] }, version: 1 })
    const result = await setupHook()

    // 削除の確認ダイアログを開いた時点の関数を持ったまま待つ
    const staleDelete = result.current.deletePerson

    // 待っている間に、相手が b の姓を直して保存した
    const onRemoteSave = mockedSubscribe.mock.calls.at(-1)![1]
    act(() => { onRemoteSave({ data: { people: [person('a', '甲野'), person('b', '相手')], families: [] }, version: 2 }) })

    // 確認して a を消す。相手が直した b は残る
    act(() => { staleDelete('a') })
    expect(result.current.persons.map(p => [p.id, p.name.surname])).toEqual([['b', '相手']])
  })

  it('編集権限がない場合は自動保存しない', async () => {
    mockedCanEdit.mockResolvedValue(false)
    const result = await setupHook()
    expect(result.current.canEdit).toBe(false)

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await new Promise(resolve => setTimeout(resolve, 1200))
    expect(mockedSave).not.toHaveBeenCalled()
  })

  it('マージ読み込みで既存人物の手動位置が保持される', async () => {
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    act(() => {
      result.current.updatePerson('p1', { x: 100, y: 200, manualPosition: true })
    })

    const incoming: FamilyTreeData = {
      people: [
        {
          id: 'p2',
          generation: 1,
          sex: null,
          name: { surname: '鈴木', given_name: '花子' },
          birth: { original_date: null, date: null, place: null },
          death: { original_date: null, date: null, place: null },
        },
      ],
      families: [],
    }

    act(() => { result.current.importFamilyTreeData(incoming, 'merge') })

    expect(result.current.persons).toHaveLength(2)
    const p1 = result.current.persons.find(p => p.id === 'p1')!
    expect(p1.x).toBe(100)
    expect(p1.y).toBe(200)
    expect(p1.manualPosition).toBe(true)
  })

  it('サーバーに保存済みのデータ（位置付き）を復元できる', async () => {
    const stored: FamilyTreeData = {
      people: [
        {
          id: 'stored_person',
          generation: 1,
          sex: null,
          name: { surname: '保存', given_name: '済み' },
          birth: { original_date: null, date: null, place: null },
          death: { original_date: null, date: null, place: null },
          position: { x: 7, y: 8 },
        },
      ],
      families: [],
    }
    mockedLoad.mockResolvedValue({ data: stored, version: 5 })

    const result = await setupHook()
    expect(result.current.persons).toHaveLength(1)
    expect(result.current.persons[0].x).toBe(7)
    expect(result.current.persons[0].manualPosition).toBe(true)

    // 保存はサーバーのバージョン(5)を前提に行われる（引数は projectId, tree, baseline, version）
    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalled(), { timeout: 3000 })
    expect(mockedSave.mock.calls[0][3]).toBe(5)
  })

  describe('保存待ちの表示と、閉じたときの持ち越し', () => {
    const remotePerson = {
      id: 'other',
      generation: 1,
      sex: null,
      name: { surname: '相手', given_name: 'が追加' },
      birth: { original_date: null, date: null, place: null },
      death: { original_date: null, date: null, place: null },
    }

    it('編集した直後から「保存中」になる（自動保存を待つ間に保存済みと出さない）', async () => {
      const result = await setupHook()
      expect(result.current.saveStatus).toBe('saved')

      act(() => { result.current.addPerson({ id: 'p1' }) })
      // 自動保存（デバウンス）はまだ走っていない
      expect(mockedSave).not.toHaveBeenCalled()
      expect(result.current.saveStatus).toBe('saving')

      await waitFor(() => expect(result.current.saveStatus).toBe('saved'), { timeout: 3000 })
      expect(result.current.savedVersion).toBe(1)
    })

    it('他の人の変更を取り込んだだけでは「保存中」にしない', async () => {
      const result = await setupHook()
      const onRemoteSave = mockedSubscribe.mock.calls[0][1]

      act(() => {
        onRemoteSave({ data: { people: [remotePerson], families: [] }, version: 3 })
      })
      expect(result.current.persons.map(p => p.id)).toEqual(['other'])
      expect(result.current.saveStatus).toBe('saved')
      expect(result.current.savedVersion).toBe(3)
      // 手元に変更がないので保存も走らない
      await new Promise(resolve => setTimeout(resolve, 1000))
      expect(mockedSave).not.toHaveBeenCalled()
    })

    it('保存を待たずに閉じても、変更を端末に残して次に開いたとき送る', async () => {
      const result = await setupHook()
      act(() => { result.current.addPerson({ id: 'p1', name: { surname: '閉', given_name: '前' } }) })

      // 自動保存の前にタブを閉じた
      act(() => { window.dispatchEvent(new Event('pagehide')) })
      const keys = Object.keys(localStorage).filter(key => key.startsWith('kakeizu:offline-draft:'))
      expect(keys).toHaveLength(1)

      // 開き直すと復元され、送られる
      const reopened = renderHook(() => useFamilyData(PROJECT_ID)).result
      await waitFor(() => expect(reopened.current.isLoading).toBe(false))
      expect(reopened.current.persons.map(p => p.displayName)).toContain('閉 前')
      await waitFor(() => expect(mockedSave).toHaveBeenCalled(), { timeout: 3000 })
    })

    it('持ち越した変更をアンドゥで取り消してから閉じたら、開き直しても戻ってこない', async () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get')
      onLine.mockReturnValue(false)
      try {
        const result = await setupHook()
        act(() => { result.current.addPerson({ id: 'p1' }) })
        // つながっていないので、保存ボタンは端末への持ち越しだけで終わる
        await act(async () => { expect(await result.current.saveNow()).toBe('offline') })

        // 取り消して、自動保存を待たずに閉じる
        act(() => { result.current.undo() })
        act(() => { window.dispatchEvent(new Event('pagehide')) })
        expect(Object.keys(localStorage).filter(key => key.startsWith('kakeizu:offline-draft:'))).toEqual([])

        const reopened = await setupHook()
        expect(reopened.current.persons).toEqual([])
        expect(reopened.current.restoredOfflineDraft).toBe(false)
      } finally {
        // 失敗しても戻す。戻さないと後のテストがすべて「オフライン」で走る
        onLine.mockRestore()
      }
    })

    it('手元に変更がなければ、閉じても何も残さない', async () => {
      await setupHook()
      act(() => { window.dispatchEvent(new Event('pagehide')) })
      expect(Object.keys(localStorage).filter(key => key.startsWith('kakeizu:offline-draft:'))).toEqual([])
    })
  })
})

it('編集で戸籍と照合情報を失わず、補正した警告をカードと一覧から除く', async () => {
  const data: FamilyTreeData = {
    people: [{ id: 'p1', generation: 1, sex: 'male', name: { surname: '甲野', given_name: '次郎' },
      birth: { original_date: null, date: '1933-08-08', place: null },
      death: { original_date: '判読不能', date: null, place: null }, unreadable: ['death_date'] }],
    families: [],
    registries: [{ id: 'r1', registered_domicile: '東京都千代田区', head_of_family: '甲野次郎',
      registry_type: 'current', member_ids: ['p1'] }],
    crossCheckIssues: [],
  }
  mockedLoad.mockResolvedValue({ data, version: 1 })
  const result = await setupHook()
  expect(result.current.persons[0].isUncertain).toBe(true)
  act(() => result.current.updatePerson('p1', {
    death: { original_date: '判読不能', date: '2020-01-01', place: null }, unreadable: [],
  }))
  expect(result.current.persons[0].isUncertain).toBe(false)
  expect(result.current.persons[0].uncertaintyReasons).toEqual([])
  expect(result.current.issues).toEqual([])
  expect(result.current.exportFamilyTreeData().registries).toEqual(data.registries)
  act(() => result.current.addPerson({ name: { surname: '確認', given_name: '追加' } }))
  expect(result.current.registries).toEqual(data.registries)
  act(() => result.current.undo())
  act(() => result.current.undo())
  expect(result.current.persons[0].isUncertain).toBe(true)
  expect(result.current.registries).toEqual(data.registries)
})

// ============================================================================
// 人物を削除しても、残すべき関係を失わない（PR #2 のレビューで見つかった不具合）
// ============================================================================
describe('人物の削除で、残すべき関係を失わない', () => {
  const human = (id: string) => ({
    id,
    generation: 1,
    sex: 'male' as const,
    name: { surname: '甲野', given_name: id },
    birth: { original_date: null, date: null, place: null },
    death: { original_date: null, date: null, place: null },
  })
  const family = (id: string, parents: string[], children: string[], marriage: [string | null, string | null] = [null, null]) => ({
    id,
    parents,
    children,
    marriage_date: { original_date: marriage[0], date: marriage[1] },
    divorce_date: { original_date: null, date: null },
    relation_type: 'blood' as const,
  })

  async function load(data: FamilyTreeData) {
    mockedLoad.mockResolvedValue({ data, version: 0 })
    return setupHook()
  }

  it('子を削除しても、親夫婦の婚姻（日付・元号の原文）は残る', async () => {
    const result = await load({
      people: [human('chichi'), human('haha'), human('ko')],
      families: [family('f', ['chichi', 'haha'], ['ko'], ['大正拾五年参月拾日', '1926-03-10'])],
    })

    act(() => { result.current.deletePerson('ko') })

    const exported = result.current.exportFamilyTreeData()
    expect(exported.families).toHaveLength(1)
    expect(exported.families[0].parents).toEqual(['chichi', 'haha'])
    expect(exported.families[0].children).toEqual([])
    expect(exported.families[0].marriage_date).toEqual({ original_date: '大正拾五年参月拾日', date: '1926-03-10' })
  })

  it('夫婦の片方を削除すると、子がいれば片親の家族として残り、婚姻日は外れる', async () => {
    const result = await load({
      people: [human('chichi'), human('haha'), human('ko')],
      families: [family('f', ['chichi', 'haha'], ['ko'], ['大正拾五年参月拾日', '1926-03-10'])],
    })

    act(() => { result.current.deletePerson('haha') })

    const exported = result.current.exportFamilyTreeData()
    expect(exported.families).toHaveLength(1)
    expect(exported.families[0].parents).toEqual(['chichi'])
    expect(exported.families[0].children).toEqual(['ko'])
    // 1人の「婚姻」は成り立たない
    expect(exported.families[0].marriage_date).toEqual({ original_date: null, date: null })
  })

  it('片親と子1人の家族で子を削除すると、関係を表せないので家族は消える', async () => {
    const result = await load({
      people: [human('oya'), human('ko')],
      families: [family('f', ['oya'], ['ko'])],
    })

    act(() => { result.current.deletePerson('ko') })
    expect(result.current.exportFamilyTreeData().families).toEqual([])
  })

  it('削除した人を含まない家族には触らない', async () => {
    // 配偶者の記載が欠けて片親だけで残った婚姻など。関係のない人の削除で消してはいけない
    const result = await load({
      people: [human('hitori'), human('kankei_nai')],
      families: [family('f', ['hitori'], [], ['昭和参拾年六月壱日', '1955-06-01'])],
    })

    act(() => { result.current.deletePerson('kankei_nai') })

    const exported = result.current.exportFamilyTreeData()
    expect(exported.families).toHaveLength(1)
    expect(exported.families[0].marriage_date.original_date).toBe('昭和参拾年六月壱日')
  })

  it('戸籍からは構成員として外すだけで、本籍は残る。照合の指摘は指していた人がいなくなったものだけ消える', async () => {
    const result = await load({
      people: [human('a'), human('b')],
      families: [],
      registries: [
        { id: 'r1', registered_domicile: '東京都千代田区', head_of_family: '甲野a', registry_type: 'current', member_ids: ['a', 'b'] },
      ],
      crossCheckIssues: [
        { severity: 'error', code: 'cross_date_mismatch', message: 'aの生年', personIds: ['a'] },
        { severity: 'error', code: 'cross_relation_mismatch', message: 'aとbの続柄', personIds: ['a', 'b'] },
        { severity: 'warning', code: 'cross_person_missing_in_primary', message: '人物に紐づかない指摘', personIds: [] },
      ],
    })

    act(() => { result.current.deletePerson('a') })

    const exported = result.current.exportFamilyTreeData()
    expect(exported.registries).toEqual([
      { id: 'r1', registered_domicile: '東京都千代田区', head_of_family: '甲野a', registry_type: 'current', member_ids: ['b'] },
    ])
    expect(exported.crossCheckIssues?.map(issue => [issue.message, issue.personIds])).toEqual([
      ['aとbの続柄', ['b']],
      ['人物に紐づかない指摘', []],
    ])
  })
})

// ============================================================================
// 保存は1つずつ順番に送る（PR #2 のレビューで見つかった不具合）
// ============================================================================
describe('保存を並べて送らない', () => {
  const human = (id: string) => ({
    id,
    generation: 1,
    sex: 'male' as const,
    name: { surname: '甲野', given_name: id },
    birth: { original_date: null, date: null, place: null },
    death: { original_date: null, date: null, place: null },
  })
  const ids = (tree: FamilyTreeData) => tree.people.map(person => person.id)

  /** 1回目の保存を止めておき、好きなときに返せるようにする */
  function holdFirstSave() {
    let finish: (outcome: 'ok' | 'throw', data?: FamilyTreeData, merged?: boolean) => void = () => {}
    mockedSave.mockImplementationOnce(
      (_projectId, tree, _baseline, expectedVersion) =>
        new Promise((resolve, reject) => {
          finish = (outcome, data, merged = false) =>
            outcome === 'throw'
              ? reject(new Error('通信エラー'))
              : resolve({ ok: true, version: expectedVersion + 1, data: data ?? tree, mergedRemoteChanges: merged })
        })
    )
    return (outcome: 'ok' | 'throw', data?: FamilyTreeData, merged?: boolean) => finish(outcome, data, merged)
  }

  /** 自動保存の待ち（デバウンス）を過ぎるまで待つ */
  const afterDebounce = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 900)) })

  it('送信中に次の保存が来ても並べて送らず、終わってから最新の状態を送る', async () => {
    const release = holdFirstSave()
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1), { timeout: 3000 })

    // 送信中に編集し、自動保存の待ちが過ぎても、2つ目は送られない
    act(() => { result.current.addPerson({ id: 'p2' }) })
    await afterDebounce()
    expect(mockedSave).toHaveBeenCalledTimes(1)

    await act(async () => { release('ok') })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(2), { timeout: 3000 })

    const [, tree, baseline, expectedVersion] = mockedSave.mock.calls[1]
    expect(ids(tree)).toEqual(['p1', 'p2'])
    // 1回目の結果（版数・基準）の上に送る。並べて送ると、古い基準のまま送って重ね直しになる
    expect(ids(baseline)).toEqual(['p1'])
    expect(expectedVersion).toBe(1)
    await waitFor(() => expect(result.current.saveStatus).toBe('saved'))
  })

  it('保存ボタンは、送信中の保存とその後の保存が終わるまで待ち、結果を返す', async () => {
    const release = holdFirstSave()
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1), { timeout: 3000 })
    act(() => { result.current.addPerson({ id: 'p2' }) })

    let finished: string | null = null
    let pressed!: Promise<void>
    act(() => { pressed = result.current.saveNow().then(status => { finished = status }) })
    await new Promise(resolve => setTimeout(resolve, 50))
    // まだ送り終わっていないので、「保存しました」とは言えない
    expect(finished).toBeNull()

    await act(async () => { release('ok'); await pressed })
    expect(finished).toBe('saved')
    expect(mockedSave).toHaveBeenCalledTimes(2)
    expect(ids(mockedSave.mock.calls[1][1])).toEqual(['p1', 'p2'])
  })

  it('送信中の保存が失敗しても、その間に来た保存の要求を捨てずに送る', async () => {
    const release = holdFirstSave()
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1), { timeout: 3000 })
    act(() => { result.current.addPerson({ id: 'p2' }) })
    await afterDebounce()

    await act(async () => { release('throw') })
    // 次の編集を待たずに、最新の状態でもう一度送る
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(ids(mockedSave.mock.calls[1][1])).toEqual(['p1', 'p2'])
    await waitFor(() => expect(result.current.saveStatus).toBe('saved'))
  })

  it('続けて送る上限で区切っても、送り残しは次の編集を待たずに送られる', async () => {
    // サーバーの保存結果が毎回手元と食い違う（送った後の編集が残っている扱い）状態を上限まで続ける
    let calls = 0
    mockedSave.mockImplementation(async (_projectId, tree, _baseline, expectedVersion) => {
      calls++
      return {
        ok: true,
        version: expectedVersion + 1,
        data: calls <= 5 ? { people: [], families: [] } : tree,
        mergedRemoteChanges: false,
      }
    })
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(5), { timeout: 3000 })
    // 上限で区切られたあとも、少し置いて続きが送られ、保存済みになる（「保存中」で止まらない）
    await waitFor(() => expect(mockedSave.mock.calls.length).toBeGreaterThanOrEqual(6), { timeout: 3000 })
    await waitFor(() => expect(result.current.saveStatus).toBe('saved'), { timeout: 3000 })
  })

  it('保存で他の人の変更が合わさっても、送信中に加えた編集は消えずに続けて送られる', async () => {
    const release = holdFirstSave()
    const result = await setupHook()

    act(() => { result.current.addPerson({ id: 'p1' }) })
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1), { timeout: 3000 })
    // 送信中に自分がもう1人加える
    act(() => { result.current.addPerson({ id: 'p2' }) })

    // サーバーでは他の人の追加（other）と合わさって保存された
    await act(async () => {
      release('ok', { people: [human('p1'), human('other')], families: [] }, true)
    })

    // 画面には3人とも残る（保存結果で置き換えると p2 が消えていた）
    await waitFor(() =>
      expect(result.current.persons.map(person => person.id).sort()).toEqual(['other', 'p1', 'p2'])
    )
    // 続けて送る保存には、相手の追加も自分の追加も入っている（相手の変更を消さない）
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(2), { timeout: 3000 })
    const [, tree, baseline] = mockedSave.mock.calls[1]
    expect(ids(tree).sort()).toEqual(['other', 'p1', 'p2'])
    expect(ids(baseline).sort()).toEqual(['other', 'p1'])
    await waitFor(() => expect(result.current.saveStatus).toBe('saved'))
  })
})

it('原本照合で日付の指摘を確認済みにでき、Undoで戻せる', async () => {
  const issue = { severity: 'warning' as const, code: 'source_date_conflict', message: '架空の原本で日付が不一致', personIds: ['p1'] }
  mockedLoad.mockResolvedValue({ data: { people: [], families: [], crossCheckIssues: [issue] }, version: 1 })
  const result = await setupHook()
  expect(result.current.issues).toContainEqual(issue)
  act(() => result.current.confirmSourceIssue(issue))
  expect(result.current.issues).not.toContainEqual(issue)
  expect(result.current.exportFamilyTreeData().crossCheckIssues ?? []).toEqual([])
  act(() => result.current.undo())
  expect(result.current.issues).toContainEqual(issue)
})

it.each(['{', '{"baselineVersion":1,"delta":{}}'])('破損した端末の変更を消さず、復旧まで保存済み版だけを表示する %s', async raw => {
  const key = 'kakeizu:offline-draft:project-1:user-1'
  localStorage.setItem(key, raw)
  const result = await setupHook()
  expect(result.current.damagedDraft).toBe(true)
  expect(result.current.canEdit).toBe(false)
  act(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('pagehide'))
  })
  expect(mockedSave).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBe(raw)
})

describe('他の人の保存と自分の操作が重なったとき', () => {
  const P = (id: string, given: string) => ({
    id, generation: 1, sex: 'male' as const, name: { surname: '甲野', given_name: given },
    birth: { date: null, original_date: null, place: null }, death: { date: null, original_date: null, place: null },
  })
  const remoteCallback = () => mockedSubscribe.mock.calls.at(-1)![1]

  beforeEach(() => {
    mockedLoad.mockResolvedValue({ data: { people: [P('a', '太郎')], families: [] }, version: 1 })
  })

  it('相手の保存を受け取った直後（描画の前）に編集しても、相手の追加した人物を消さない', async () => {
    const result = await setupHook()
    act(() => {
      remoteCallback()({ version: 2, data: { people: [P('a', '太郎'), P('b', '花子')], families: [] } })
      result.current.updatePerson('a', { name: { surname: '甲野', given_name: '一郎' } })
    })
    expect(result.current.persons.map(p => `${p.id}:${p.name.given_name}`).sort()).toEqual(['a:一郎', 'b:花子'])
    await waitFor(() => expect(mockedSave).toHaveBeenCalled(), { timeout: 3000 })
    expect(mockedSave.mock.calls.at(-1)![1].people.map(p => p.id).sort()).toEqual(['a', 'b'])
  })

  it('同じ瞬間に続けて2人追加しても、両方残る', async () => {
    const result = await setupHook()
    act(() => {
      result.current.addPerson({ id: 'x', name: { surname: '乙', given_name: '一' } })
      result.current.addPerson({ id: 'y', name: { surname: '乙', given_name: '二' } })
    })
    expect(result.current.persons.map(p => p.id).sort()).toEqual(['a', 'x', 'y'])
  })

  it('自分の保存の折り返しが応答より先に届いても、アンドゥで自分の操作を戻せる', async () => {
    mockedSave.mockImplementation(async (_projectId, tree, _baseline, expectedVersion) => {
      remoteCallback()({ version: expectedVersion + 1, data: tree })
      await new Promise(resolve => setTimeout(resolve, 10))
      return { ok: true, version: expectedVersion + 1, data: tree, mergedRemoteChanges: false }
    })
    const result = await setupHook()
    act(() => { result.current.updatePerson('a', { name: { surname: '甲野', given_name: '一郎' } }) })
    await waitFor(() => expect(result.current.saveStatus).toBe('saved'), { timeout: 3000 })
    act(() => { result.current.undo() })
    expect(result.current.persons[0].name.given_name).toBe('太郎')
  })

  it('相手の新しい版が自分の保存の応答より先に届いても、版数を古い方へ戻さない', async () => {
    let saves = 0
    mockedSave.mockImplementation(async (_projectId, tree, baseline, expectedVersion) => {
      saves++
      if (saves === 1) {
        // 自分の保存（版2）の上に、相手が b を足して版3を保存した。その通知が先に届く
        remoteCallback()({ version: expectedVersion + 2, data: { ...tree, people: [...tree.people, P('b', '花子')] } })
        await new Promise(resolve => setTimeout(resolve, 10))
        return { ok: true, version: expectedVersion + 1, data: tree, mergedRemoteChanges: false }
      }
      // 2回目の保存があるなら、相手の b を自分の変更として送り直していないこと
      expect(baseline.people.map(p => p.id).sort()).toEqual(['a', 'b'])
      return { ok: true, version: expectedVersion + 1, data: tree, mergedRemoteChanges: false }
    })
    const result = await setupHook()
    act(() => { result.current.updatePerson('a', { name: { surname: '甲野', given_name: '一郎' } }) })
    await waitFor(() => expect(result.current.savedVersion).toBe(3), { timeout: 3000 })
    expect(result.current.persons.map(p => p.id).sort()).toEqual(['a', 'b'])
  })
})
