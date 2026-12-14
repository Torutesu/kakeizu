import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  processFamilyData,
  toFamilyTreeData,
  generateId,
  buildDisplayName,
  ProcessedPerson,
  FamilyGroup,
  FamilyTreeData
} from '../utils/familyDataProcessor'
import { useUndoRedo } from './useUndoRedo'
import { mergeFamilyTreeData } from '../utils/mergeFamilyData'
import { ConsistencyIssue } from '../utils/consistency'
import type { RegistryData } from '../utils/familyDataProcessor'
import { getSupabaseBrowserClient } from '../lib/supabase/client'
import { loadTreeRevision, saveTreeRevision } from '../lib/db/trees'
import { subscribeTreeRevision } from '../lib/db/treeRealtime'
import { fetchCanEditProject } from '../lib/db/projects'
import {
  canonicalJson,
  mergeTreeChanges,
  hasNoChanges,
  computeTreeDelta,
  applyTreeDelta,
  hasDelta,
} from '../utils/mergeTreeChanges'
import {
  loadOfflineDraft,
  saveOfflineDraft,
  clearOfflineDraft,
} from '../lib/offlineDraft'
import { mergePersonsInState, findMergeCandidates, MergeCandidate } from '../utils/mergePersons'

// 保存の状態。要件v1.1 4.5で「最新の保存を正とする」となったため、
// 競合で保存を止める状態は無くなった（同じ箇所は後から保存した側が勝つ）。
// offline は「送れていないが、変更は端末に持ち越してある」状態
export type SaveStatus = 'saved' | 'saving' | 'offline' | 'error'

const AUTOSAVE_DEBOUNCE_MS = 800
// 1回の保存要求で続けて送る上限。送った後の編集が次々に来ても、ここで一度区切る
// （残りは次の自動保存で送られる）。想定外の応答で送り続けないための歯止めでもある
const MAX_SAVE_ROUNDS = 5

// 参照を変えないための空配列（毎回新しい配列を作るとuseEffectが無駄に再実行される）
const EMPTY_REGISTRIES: RegistryData[] = []
const EMPTY_ISSUES: ConsistencyIssue[] = []

interface FamilyDataState {
  persons: ProcessedPerson[]
  families: FamilyGroup[]
  // 検出された指摘（論理矛盾＋2モデル照合）。一覧表示に使う
  issues?: ConsistencyIssue[]
  // 2モデル照合の食い違い。人物・家族から再構築できないため状態として保持する
  crossCheckIssues?: ConsistencyIssue[]
  // 元になった戸籍（本籍・筆頭者）。同じく人物・家族からは再構築できない
  registries?: RegistryData[]
}

interface UseFamilyDataReturn {
  // データ
  persons: ProcessedPerson[]
  families: FamilyGroup[]
  // 検出された指摘（論理矛盾＋2モデル照合）
  issues: ConsistencyIssue[]
  confirmSourceIssue: (issue: ConsistencyIssue) => void
  // 元になった戸籍（本籍・筆頭者）
  registries: RegistryData[]

  // 状態
  isLoading: boolean
  error: string | null
  saveStatus: SaveStatus
  /** サーバー上の版数。自分の保存・他の人の保存の受信で進む（保存を待つ確認手順が見る） */
  savedVersion: number
  canEdit: boolean
  /** 端末に持ち越した未保存の変更を復元したか（画面で知らせるために使う） */
  damagedDraft: boolean
  restoredOfflineDraft: boolean

  // 操作
  addPerson: (personData: Partial<ProcessedPerson>) => void
  updatePerson: (id: string, updates: Partial<ProcessedPerson>) => void
  deletePerson: (id: string) => void
  addFamily: (familyData: {
    parentIds: string[]
    childrenIds?: string[]
    marriageDate?: string
    divorceDate?: string
    relationType: 'blood' | 'adoption'
  }) => void
  updateFamily: (id: string, updates: Partial<FamilyGroup>) => void
  deleteFamily: (id: string) => void
  /** 2人を1人にまとめる（取り込み時に別人として残ったものを人の判断で統合する） */
  mergePersons: (keepId: string, dropId: string) => void
  /** 同一人物の可能性がある組。提示するだけで自動では統合しない */
  mergeCandidates: MergeCandidate[]

  // 一括インポート・エクスポート（戻り値は名寄せの結果サマリー）
  importFamilyTreeData: (
    data: FamilyTreeData,
    mode?: 'merge' | 'replace'
  ) => { mergedPersonCount: number; addedPersonCount: number }
  exportFamilyTreeData: () => FamilyTreeData
  /** 保存を最後まで待ち、終わったときの状態を返す */
  saveNow: () => Promise<SaveStatus>

  // アンドゥ・リドゥ
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void

  // ユーティリティ
  getPersonById: (id: string) => ProcessedPerson | undefined
  getFamilyById: (id: string) => FamilyGroup | undefined
  refreshData: () => Promise<void>
}

/**
 * 案件（プロジェクト）の家系図データを管理するフック。
 * データはSupabaseのtree_revisionsに保存され、変更はデバウンス付きで自動保存される。
 * versionによる楽観ロックで他ユーザーとの同時編集による上書きを防ぐ。
 */
export function useFamilyData(projectId: string): UseFamilyDataReturn {
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [canEdit, setCanEdit] = useState(false)
  const [damagedDraft, setDamagedDraft] = useState(false)
  const [restoredOfflineDraft, setRestoredOfflineDraft] = useState(false)
  // 持ち越しの保存先を利用者ごとに分ける（共用PCで他人の未保存分を拾わないため）
  const userIdRef = useRef<string | null>(null)
  // 復元した持ち越しを、読み込み直後に一度だけ送るための印
  const pendingSendRef = useRef(false)

  // サーバー上のバージョン。保存成功・他の人の保存の受信のたびに進める
  const versionRef = useRef(0)
  // 画面から見える版数。refだけだと描画に出ないため、同じ値を state にも持つ
  const [savedVersion, setSavedVersion] = useState(0)
  const setVersion = useCallback((version: number) => {
    versionRef.current = version
    setSavedVersion(version)
  }, [])
  // 最後にサーバーと同期した内容。自分が触った範囲を判定するための基準にする。
  // これが無いと、保存時に「自分の変更」と「相手の変更」を区別できない
  const baselineRef = useRef<FamilyTreeData>({ people: [], families: [] })
  const saveStatusRef = useRef<SaveStatus>('saved')
  saveStatusRef.current = saveStatus

  // アンドゥ・リドゥ機能
  const {
    currentState,
    canUndo,
    canRedo,
    pushState,
    resetHistory,
    rebaseHistory,
    undo: undoState,
    redo: redoState,
  } = useUndoRedo<FamilyDataState>({ persons: [], families: [] })

  const { persons, families, crossCheckIssues } = currentState
  // 毎回 `?? []` で新しい配列を作ると、自動保存のuseEffectが描画のたびに張り直される。
  // 空の配列は使い回す
  const registries = currentState.registries ?? EMPTY_REGISTRIES
  const issues = currentState.issues ?? EMPTY_ISSUES

  // 非同期処理（複数ファイルの連続マージなど）から呼ばれても常に最新のstateを
  // 参照できるよう、refに現在値を持たせる（クロージャの古いstateによるデータ欠落防止）
  const currentStateRef = useRef(currentState)
  currentStateRef.current = currentState

  // データ読み込み
  const loadData = useCallback(async () => {
    try {
      setIsLoading(true)
      setError(null)

      const supabase = getSupabaseBrowserClient()
      const [revision, editable, auth] = await Promise.all([
        loadTreeRevision(projectId),
        fetchCanEditProject(projectId),
        supabase.auth.getUser(),
      ])
      const userId = auth.data.user?.id ?? null
      userIdRef.current = userId
      setVersion(revision.version)
      baselineRef.current = revision.data
      pendingSendRef.current = false

      // オフライン中に加えた変更が端末に残っていれば、いまのサーバーの内容へ重ね直す。
      // まるごとではなく「何を変えたか」だけを持ち越しているため、
      // その間に他の人が入れた変更は失われない
      let restored = revision.data
      let hasPending = false
      const draft = editable && userId ? loadOfflineDraft(projectId, userId) : null
      // 壊れた差分は端末に残し、復旧前に空の画面や古い版を送信しない。
      const damaged = draft === 'invalid'
      setDamagedDraft(damaged)
      setCanEdit(editable && !damaged)
      if (draft && !damaged && hasDelta(draft.delta)) {
        restored = applyTreeDelta(revision.data, draft.delta)
        hasPending = true
      }

      setSaveStatus(hasPending ? 'offline' : 'saved')
      setRestoredOfflineDraft(hasPending)
      // つながった状態で復元した場合は、そのまま送る。
      // 次の編集を待つと、**送られないまま残っていることに気づけない**
      if (hasPending) pendingSendRef.current = true

      const processed = processFamilyData(restored)
      // 読み込んだ状態をアンドゥ履歴の起点にする（空の状態までアンドゥで戻れないようにする）
      resetHistory(
        {
          persons: processed.persons,
          families: processed.families,
          issues: processed.issues,
          crossCheckIssues: restored.crossCheckIssues,
          registries: restored.registries,
        },
        'データ読み込み'
      )
    } catch {
      setCanEdit(false)
      setError('データの読み込みに失敗しました。通信状態を確認してください。')
    } finally {
      setIsLoading(false)
    }
  }, [projectId, resetHistory])

  // 初回読み込み
  useEffect(() => {
    loadData()
  }, [loadData])

  /** FamilyTreeData を画面の状態へ変換する */
  const toState = useCallback((data: FamilyTreeData): FamilyDataState => {
    const processed = processFamilyData(data)
    return {
      persons: processed.persons,
      families: processed.families,
      issues: processed.issues,
      crossCheckIssues: data.crossCheckIssues,
      registries: data.registries,
    }
  }, [])

  /** 画面の状態を FamilyTreeData に戻す */
  const fromState = useCallback((state: FamilyDataState): FamilyTreeData => {
    return toFamilyTreeData(
      state.persons,
      state.families,
      state.crossCheckIssues,
      state.registries
    )
  }, [])

  // 部分的な編集でも戸籍・照合情報を引き継ぐ。人物カードと指摘一覧は同じ
  // 再判定結果から作り直し、補正済みの警告だけが残ることを防ぐ。
  const pushEditedState = useCallback((changes: Partial<FamilyDataState>, label: string) => {
    const next = toState(fromState({ ...currentStateRef.current, ...changes }))
    pushState(next, label)
    // 描画を待たずに最新へ。同じ瞬間に続けて操作されても（2回の追加など）前の操作を土台にする
    currentStateRef.current = next
  }, [pushState, toState, fromState])

  /**
   * 他の利用者の変更を取り込む。
   *
   * **現在の状態だけでなく、アンドゥ履歴のすべての地点にも重ねる。**
   * 現在の状態にしか反映しないと、アンドゥしたときに相手の変更まで巻き戻り、
   * それがそのまま保存されてしまう（相手の作業を消すことになる）。
   *
   * 重ね方は地点によって変える。
   * - 現在の地点: 自分の未保存の変更を相手の内容に重ねる（これから保存する自分が、あとの保存として勝つ）
   * - それ以外（アンドゥ・リドゥの先）: 相手が変えた要素は相手の値にする。
   *   過去の地点と baseline の差は「自分が既に保存した操作の手前」であって未保存の変更ではない。
   *   これを自分の変更として重ねると、同じ人物を相手があとから直していた場合に、
   *   アンドゥで相手より前の値へ戻り、それが保存されて相手の作業が消えていた
   */
  const applyRemoteChange = useCallback((remote: FamilyTreeData, baseline: FamilyTreeData) => {
    const remoteDelta = computeTreeDelta(baseline, remote)
    // 現在の地点は、描画を待たずに最新へ反映する。描画までの間に操作されると、
    // 相手の変更が入る前の状態を土台に組み立て、それが保存されて相手の変更が消えていた
    currentStateRef.current = toState(mergeTreeChanges(baseline, fromState(currentStateRef.current), remote))
    rebaseHistory((state, isCurrent) =>
      toState(
        isCurrent
          ? mergeTreeChanges(baseline, fromState(state), remote)
          : applyTreeDelta(fromState(state), remoteDelta)
      )
    )
  }, [rebaseHistory, toState, fromState])

  // 保存1回分。保存中に加えた変更を取りこぼさないよう、実行時点の最新stateから組み立てる。
  // 戻り値は終わったときの状態（保存ボタンが結果を正しく伝えるため）
  const persistOnceRef = useRef<() => Promise<SaveStatus>>(async () => 'saved')
  persistOnceRef.current = async () => {
    if (isLoading || !canEdit || error) return saveStatusRef.current
    const state = currentStateRef.current
    const local = toFamilyTreeData(
      state.persons,
      state.families,
      state.crossCheckIssues,
      state.registries
    )
    const userId = userIdRef.current
    if (hasNoChanges(baselineRef.current, local)) {
      if (userId) clearOfflineDraft(projectId, userId)
      setSaveStatus('saved')
      setRestoredOfflineDraft(false)
      return 'saved'
    }

    // 送る前に端末へ持ち越す。送信中にタブを閉じても・通信が切れても変更が残る
    const delta = computeTreeDelta(baselineRef.current, local)
    const retained = userId && saveOfflineDraft(projectId, userId, {
      baselineVersion: versionRef.current,
      delta,
      savedAt: new Date().toISOString(),
    })

    // つながっていないと分かっているなら、送らずに持ち越しだけで済ませる
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const status = retained ? 'offline' : 'error'
      setSaveStatus(status)
      return status
    }

    setSaveStatus('saving')
    try {
      const result = await saveTreeRevision(
        projectId,
        local,
        baselineRef.current,
        versionRef.current
      )
      if (result.ok) {
        // 保存の応答より先に、もっと新しい版（自分の保存の上に相手が重ねたもの）を
        // 受け取っていることがある。そのときは版数・baseline を古い方へ戻さない。
        // 戻すと相手の版の内容が「自分の変更」に見え、次の保存で相手の編集を上書きしていた
        if (result.version > versionRef.current) {
          setVersion(result.version)
          baselineRef.current = result.data
          // 保存の直前に他の人の変更が入っていた場合、実際に保存された内容は
          // 手元と違う。画面を合わせないと、消えたはずの人物が残って見える。
          // **画面を保存結果で置き換えてはいけない。**送信中に加えた編集が消え、
          // 次の保存でも送られなくなる。保存結果の上に「送った後の編集」を重ね直す
          // （applyRemoteChange が現在の状態も描画を待たずに更新するため、続けて送る保存も最新から組み立てる）
          if (result.mergedRemoteChanges) applyRemoteChange(result.data, local)
        }
        // 送った後の編集が残っていれば、持ち越しは消さない（続けて保存される）
        const stillPending = !hasNoChanges(baselineRef.current, fromState(currentStateRef.current))
        if (userId && !stillPending) clearOfflineDraft(projectId, userId)
        setSaveStatus(stillPending ? 'saving' : 'saved')
        setRestoredOfflineDraft(false)
        return stillPending ? 'saving' : 'saved'
      }
      setSaveStatus('error')
      return 'error'
    } catch {
      // 通信が切れている場合は異常ではない。持ち越して、つながったら送る
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const status = offline && retained ? 'offline' : 'error'
      setSaveStatus(status)
      return status
    }
  }

  // 保存は1つずつ順番に送る。
  //
  // 並べて送ると、保存の前段（認証の確認）の待ち時間しだいで**後から始めた保存が
  // 先に書き込まれる**ことがある。遅れた方は版数の食い違いから相手の保存として
  // 重ね直され、古い編集が新しい編集の上に書き戻される（最新の入力が消える）。
  // 送信中に保存の要求が来たら印だけ付け、終わってから最新の状態でもう一度送る。
  // 失敗しても印が付いていればもう一度送る（要求を捨てて取りこぼさない）。
  const inflightSaveRef = useRef<Promise<SaveStatus> | null>(null)
  const saveAgainRef = useRef(false)
  // 送信中に届いた他の人の保存（いちばん新しい版だけ）と、それを取り込む処理
  const savingRef = useRef(false)
  // 送り残しの続きを送る予約。画面を離れたら取り消す（離れた後に保存・端末への書き戻しを走らせない）
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
  }, [])
  const pendingRemoteRef = useRef<{ data: FamilyTreeData; version: number } | null>(null)
  const receiveRemoteRef = useRef<(remote: { data: FamilyTreeData; version: number }) => void>(() => {})
  const persistRef = useRef<() => Promise<SaveStatus>>(async () => 'saved')
  persistRef.current = () => {
    if (inflightSaveRef.current) {
      saveAgainRef.current = true
      // 呼んだ側（保存ボタン）は、この要求分の保存が終わるまで待てる
      return inflightSaveRef.current
    }
    const run = (async () => {
      let status: SaveStatus = 'saved'
      // 送信中の印。inflightSaveRef は送信の開始より後に入るため、それより先に立てる
      savingRef.current = true
      try {
        let rounds = 0
        do {
          saveAgainRef.current = false
          status = await persistOnceRef.current()
          rounds++
          // 保存結果に重ね直した「送った後の編集」は、印が無くても続けて送る
          if (status === 'saving') saveAgainRef.current = true
        } while (saveAgainRef.current && rounds < MAX_SAVE_ROUNDS)
      } finally {
        inflightSaveRef.current = null
        savingRef.current = false
        // 送信中に届いた他の人の保存を、自分の保存の結果が出てから取り込む（下の購読を参照）
        const pending = pendingRemoteRef.current
        pendingRemoteRef.current = null
        if (pending) receiveRemoteRef.current(pending)
      }
      // 上限で区切ったときに送り残しがあれば、少し置いてから続きを送る。
      // ここで何もしないと、次の編集が来るまで送られず「保存中」のまま止まる
      if (saveAgainRef.current || status === 'saving') {
        saveAgainRef.current = false
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
        retryTimerRef.current = setTimeout(() => { void persistRef.current() }, AUTOSAVE_DEBOUNCE_MS)
      }
      return status
    })()
    inflightSaveRef.current = run
    return run
  }

  // つながったら、持ち越していた変更を送る
  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleOnline = () => { void persistRef.current() }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [])

  // 読み込み時に復元した持ち越しを送る
  useEffect(() => {
    if (isLoading || !canEdit || !pendingSendRef.current) return
    pendingSendRef.current = false
    void persistRef.current()
  }, [isLoading, canEdit])

  // 自動保存（デバウンス付き）
  const isFirstRenderRef = useRef(true)
  useEffect(() => {
    if (isLoading) return
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false
      return
    }
    if (!canEdit) return

    // 保存までの待ち（デバウンス）の間も「保存済み」と出さない。
    // 出したままだと、未保存の変更があるのに保存済みと表示され、
    // その間に閉じた人は変更が残ったと思い込む。
    // 他の人の変更を取り込んだだけ（手元の変更なし）のときは表示を変えない
    const state = currentStateRef.current
    const local = toFamilyTreeData(state.persons, state.families, state.crossCheckIssues, state.registries)
    const hasLocalChanges = !hasNoChanges(baselineRef.current, local)
    if (hasLocalChanges) setSaveStatus('saving')

    const timeoutId = setTimeout(() => { persistRef.current() }, AUTOSAVE_DEBOUNCE_MS)
    return () => clearTimeout(timeoutId)
  }, [persons, families, registries, crossCheckIssues, isLoading, canEdit])

  // 保存を待たずにタブを閉じた・再読み込みした場合も、変更を端末に残す。
  // 自動保存は入力が止まってから走るため、その間に閉じると消えていた。
  // 残した分は次に開いたときに復元して送る（オフラインの持ち越しと同じ経路）
  useEffect(() => {
    if (typeof window === 'undefined' || !canEdit || isLoading || error) return
    const stash = () => {
      const userId = userIdRef.current
      if (!userId) return
      const state = currentStateRef.current
      const local = toFamilyTreeData(state.persons, state.families, state.crossCheckIssues, state.registries)
      // 変更が無いなら、前に残した持ち越しも消す。持ち越した変更をアンドゥで取り消して
      // すぐ閉じると、古い持ち越しが残り、次に開いたとき取り消したはずの変更が戻っていた
      if (hasNoChanges(baselineRef.current, local)) {
        clearOfflineDraft(projectId, userId)
        return
      }
      saveOfflineDraft(projectId, userId, {
        baselineVersion: versionRef.current,
        delta: computeTreeDelta(baselineRef.current, local),
        savedAt: new Date().toISOString(),
      })
    }
    window.addEventListener('pagehide', stash)
    return () => window.removeEventListener('pagehide', stash)
  }, [projectId, canEdit, isLoading, error])

  useEffect(() => {
    if (saveStatus !== 'error' && saveStatus !== 'saving') return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saveStatus])

  // 明示的な保存（保存ボタン用）。送信中の保存があれば、その後の保存まで終わるのを待つ。
  // 結果を返す（未送信なのに「保存しました」と出さないため）
  const saveNow = useCallback(async (): Promise<SaveStatus> => {
    if (!canEdit) return saveStatusRef.current
    return persistRef.current()
  }, [canEdit])

  // 他の利用者の保存を受け取って画面へ反映する（要件v1.1 4.5）
  useEffect(() => {
    if (isLoading) return

    receiveRemoteRef.current = remote => {
      // 自分の保存が返ってきた場合は何もしない（版数が進んでいないもの）
      if (remote.version <= versionRef.current) return

      // 相手の内容に、自分のまだ保存されていない変更を重ねる。
      // 相手の保存で自分の編集中の内容が消えないようにするため
      const baseline = baselineRef.current
      baselineRef.current = remote.data
      setVersion(remote.version)
      applyRemoteChange(remote.data, baseline)
    }
    return subscribeTreeRevision(projectId, remote => {
      // 自分の保存の送信中は取り込まずに預かる。届いたのが自分の保存の折り返しだと、
      // 応答の前には見分けられず、自分の変更を「相手の変更」として履歴の全地点に重ね、
      // アンドゥが効かなくなっていた。保存の結果が出てから、版数で見分けて取り込む
      if (savingRef.current) {
        if (!pendingRemoteRef.current || remote.version > pendingRemoteRef.current.version) {
          pendingRemoteRef.current = remote
        }
        return
      }
      receiveRemoteRef.current(remote)
    })
  }, [projectId, isLoading, applyRemoteChange, setVersion])

  // ---- 編集の操作 ----
  // どれも描画時の persons / families ではなく、呼ばれた時点の最新（currentStateRef）から組み立てる。
  // 確認ダイアログを待つ間などに古い関数が呼ばれると、その間に取り込んだ他の人の保存を
  // 古い状態で上書きし、それが「自分の変更」として保存されて相手の編集が消えていたため

  // 人物追加
  const addPerson = useCallback((personData: Partial<ProcessedPerson>) => {
    const { persons, families } = currentStateRef.current
    const newPerson: ProcessedPerson = {
      id: generateId('person'),
      generation: 1,
      sex: 'male',
      name: {
        surname: '',
        given_name: ''
      },
      birth: {
        original_date: null,
        date: null,
        place: null
      },
      death: {
        original_date: null,
        date: null,
        place: null
      },
      x: 0,
      y: 0,
      displayName: '',
      isUncertain: false,
      uncertaintyReasons: [],
      manualPosition: false,
      ...personData
    }

    // 表示名を更新
    newPerson.displayName = buildDisplayName(newPerson.name)

    const newPersons = [...persons, newPerson]
    pushEditedState({ persons: newPersons, families }, `${newPerson.displayName}を追加`)
  }, [pushEditedState])

  // 人物更新
  const updatePerson = useCallback((id: string, updates: Partial<ProcessedPerson>) => {
    const { persons, families } = currentStateRef.current
    const newPersons = persons.map(person => {
      if (person.id === id) {
        const updated = { ...person, ...updates }
        // 名前が更新された場合は表示名も更新
        if (updates.name) {
          updated.displayName = buildDisplayName(updated.name)
        }
        return updated
      }
      return person
    })

    const updatedPerson = newPersons.find(p => p.id === id)
    const actionName = updatedPerson ? `${updatedPerson.displayName}を更新` : '人物を更新'
    pushEditedState({ persons: newPersons, families }, actionName)
  }, [pushEditedState])

  // 人物削除
  const deletePerson = useCallback((id: string) => {
    const { persons, families } = currentStateRef.current
    const registries = currentStateRef.current.registries ?? EMPTY_REGISTRIES
    const crossCheckIssues = currentStateRef.current.crossCheckIssues
    const personToDelete = persons.find(p => p.id === id)
    const newPersons = persons.filter(person => person.id !== id)

    // 家族関係からは、その人だけを外す（家族ごと消さない）。
    // 以前は関わる家族を丸ごと消しており、**子を1人消すと親夫婦の婚姻（婚姻日・
    // 元号の原文を含む）まで消えていた。**その人を含まない家族には触らない
    const newFamilies = families.flatMap(family => {
      const wasParent = family.parents.some(p => p.id === id)
      const wasChild = family.children.some(c => c.id === id)
      if (!wasParent && !wasChild) return [family]

      const parents = family.parents.filter(p => p.id !== id)
      const children = family.children.filter(c => c.id !== id)
      // 親が残らない、または親1人だけで子もいない「家族」は、関係を表せないので消す
      if (parents.length === 0) return !wasParent && children.length ? [{ ...family, children }] : []
      if (parents.length === 1 && children.length === 0) return []

      // 夫婦の片方を消したら、婚姻・離婚の日付は残った1人の家族には当てはまらない
      const spouseRemoved = wasParent && parents.length === 1
      return [{
        ...family,
        parents,
        children,
        ...(spouseRemoved
          ? {
              marriageDate: undefined,
              divorceDate: undefined,
              marriageOriginalDate: null,
              divorceOriginalDate: null,
            }
          : {}),
      }]
    })

    // 戸籍からは構成員として外すだけ（本籍・筆頭者の情報は残す）。
    // 照合の指摘は、指していた人がいなくなったものだけを消す
    // （もともと人物に紐づかない指摘は残す）
    const newRegistries = registries.map(registry =>
      registry.member_ids.includes(id)
        ? { ...registry, member_ids: registry.member_ids.filter(memberId => memberId !== id) }
        : registry
    )
    const newCrossCheckIssues = crossCheckIssues
      ?.map(issue =>
        issue.personIds.includes(id)
          ? { ...issue, personIds: issue.personIds.filter(personId => personId !== id) }
          : issue
      )
      .filter((issue, index) => issue.personIds.length > 0 || crossCheckIssues[index].personIds.length === 0)

    const actionName = personToDelete ? `${personToDelete.displayName}を削除` : '人物を削除'
    pushEditedState(
      {
        persons: newPersons,
        families: newFamilies,
        registries: newRegistries,
        crossCheckIssues: newCrossCheckIssues,
      },
      actionName
    )
  }, [pushEditedState])

  // 人物の統合。取り込み時の名寄せは保守的に別人として残すため、
  // 婚姻改姓などをあとから人の判断でまとめられるようにする
  const mergePersons = useCallback((keepId: string, dropId: string) => {
    const { persons, families } = currentStateRef.current
    const registries = currentStateRef.current.registries ?? EMPTY_REGISTRIES
    const crossCheckIssues = currentStateRef.current.crossCheckIssues
    const keep = persons.find(p => p.id === keepId)
    const drop = persons.find(p => p.id === dropId)
    if (!keep || !drop) return

    const result = mergePersonsInState(persons, families, registries, keepId, dropId)
    pushEditedState(
      {
        persons: result.persons,
        families: result.families,
        crossCheckIssues: (crossCheckIssues ?? []).map(issue => ({ ...issue, personIds: [...new Set(issue.personIds.map(id => id === dropId ? keepId : id))] })),
        registries: result.registries,
      },
      `${drop.displayName}を${keep.displayName}にまとめる`
    )
  }, [pushEditedState])

  const mergeCandidates = useMemo(
    () => findMergeCandidates(persons, families),
    [persons, families]
  )

  // 家族関係追加
  const addFamily = useCallback((familyData: {
    parentIds: string[]
    childrenIds?: string[]
    marriageDate?: string
    divorceDate?: string
    relationType: 'blood' | 'adoption'
  }) => {
    const { persons, families } = currentStateRef.current
    const parents = familyData.parentIds
      .map(id => persons.find(p => p.id === id))
      .filter((p): p is ProcessedPerson => p !== undefined)

    const children = (familyData.childrenIds || [])
      .map(id => persons.find(p => p.id === id))
      .filter((p): p is ProcessedPerson => p !== undefined)

    const newFamily: FamilyGroup = {
      id: generateId('family'),
      parents,
      children,
      marriageDate: familyData.marriageDate,
      divorceDate: familyData.divorceDate,
      relationType: familyData.relationType,
      marriageLines: [],
      childrenLines: []
    }

    const newFamilies = [...families, newFamily]
    const parentNames = parents.map(p => p.displayName).join('と')
    const actionName = parents.length > 1 ? `${parentNames}の関係を追加` : `${parentNames}の家族関係を追加`
    pushEditedState({ persons, families: newFamilies }, actionName)
  }, [pushEditedState])

  // 家族関係更新
  const updateFamily = useCallback((id: string, updates: Partial<FamilyGroup>) => {
    const { persons, families } = currentStateRef.current
    const newFamilies = families.map(family =>
      family.id === id ? { ...family, ...updates } : family
    )
    pushEditedState({ persons, families: newFamilies }, '家族関係を更新')
  }, [pushEditedState])

  // 家族関係削除
  const deleteFamily = useCallback((id: string) => {
    const { persons, families } = currentStateRef.current
    const familyToDelete = families.find(f => f.id === id)
    const newFamilies = families.filter(family => family.id !== id)

    let actionName = '家族関係を削除'
    if (familyToDelete && familyToDelete.parents.length > 0) {
      const parentNames = familyToDelete.parents.map(p => p.displayName).join('と')
      actionName = `${parentNames}の関係を削除`
    }

    pushEditedState({ persons, families: newFamilies }, actionName)
  }, [pushEditedState])

  // データの一括インポート（戸籍PDF解析結果やJSONファイルの読み込みに使用）
  // merge: 氏名・生没年による名寄せ付きで既存データへ統合（重複人物は単一ノードになる）
  // replace: 既存データを完全に置き換え
  const importFamilyTreeData = useCallback((data: FamilyTreeData, mode: 'merge' | 'replace' = 'merge') => {
    if (mode === 'replace') {
      const processed = processFamilyData(data)
      pushState(
        {
          persons: processed.persons,
          families: processed.families,
          issues: processed.issues,
          crossCheckIssues: data.crossCheckIssues,
          registries: data.registries,
        },
        'データを読み込み（置き換え）'
      )
      return { mergedPersonCount: 0, addedPersonCount: data.people.length }
    }

    const {
      persons: currentPersons,
      families: currentFamilies,
      crossCheckIssues: currentIssues,
    } = currentStateRef.current
    const existingRaw = toFamilyTreeData(currentPersons, currentFamilies, currentIssues, currentStateRef.current.registries)
    const { data: mergedData, mergedPersonCount, addedPersonCount } =
      mergeFamilyTreeData(existingRaw, data)

    const processed = processFamilyData(mergedData)
    pushState(
      {
        persons: processed.persons,
        families: processed.families,
        issues: processed.issues,
        crossCheckIssues: mergedData.crossCheckIssues,
        registries: mergedData.registries,
      },
      `戸籍データを読み込み（追加${addedPersonCount}人・統合${mergedPersonCount}人）`
    )
    return { mergedPersonCount, addedPersonCount }
  }, [pushState])

  // 候補値は自動採用しない。原本照合後に現在の値を採用した操作をUndo可能な履歴へ残す。
  const confirmSourceIssue = useCallback((issue: ConsistencyIssue) => {
    if (!canEdit || !['source_date_conflict', 'draft_pending', 'draft_relation_pending'].includes(issue.code)) return
    const state = currentStateRef.current
    const key = canonicalJson(issue)
    const remaining = (state.crossCheckIssues ?? []).filter(value => canonicalJson(value) !== key)
    const data = toFamilyTreeData(state.persons, state.families, remaining, state.registries)
    const processed = processFamilyData(data)
    const next = { ...state, persons: processed.persons, families: processed.families, issues: processed.issues,
      crossCheckIssues: remaining }
    pushState(next, '原本を照合して指摘を確認済みにした')
    // ほかの編集の操作と同じく、描画を待たずに最新へ
    currentStateRef.current = next
  }, [canEdit, pushState])

  // 現在のデータを可搬性のあるFamilyTreeData形式で取得（書き出し用）
  // 依存に registries が無く、戸籍だけが変わった後（相手の保存など）は古い戸籍を書き出していた
  const exportFamilyTreeData = useCallback((): FamilyTreeData => {
    return toFamilyTreeData(persons, families, crossCheckIssues, registries)
  }, [persons, families, crossCheckIssues, registries])

  // 人物検索
  const getPersonById = useCallback((id: string) => {
    return persons.find(person => person.id === id)
  }, [persons])

  // 家族検索
  const getFamilyById = useCallback((id: string) => {
    return families.find(family => family.id === id)
  }, [families])

  // データ再読み込み（保存に失敗したときの復帰にも使用）
  const refreshData = useCallback(async () => {
    await loadData()
  }, [loadData])

  // アンドゥ・リドゥ操作
  const undo = useCallback(() => {
    undoState()
  }, [undoState])

  const redo = useCallback(() => {
    redoState()
  }, [redoState])

  return {
    persons,
    families,
    issues,
    confirmSourceIssue,
    registries,
    isLoading,
    error,
    saveStatus,
    savedVersion,
    canEdit,
    damagedDraft,
    restoredOfflineDraft,
    addPerson,
    updatePerson,
    deletePerson,
    addFamily,
    updateFamily,
    deleteFamily,
    mergePersons,
    mergeCandidates,
    importFamilyTreeData,
    exportFamilyTreeData,
    saveNow,
    canUndo,
    canRedo,
    undo,
    redo,
    getPersonById,
    getFamilyById,
    refreshData
  }
}
