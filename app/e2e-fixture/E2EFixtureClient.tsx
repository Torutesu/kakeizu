'use client'

import { useEffect, useState } from 'react'
import { FieldEvidenceReview } from '@/components/FieldEvidenceReview'
import { mergeFieldEvidence } from '@/utils/fieldEvidence'
import { FamilyTree } from '@/components/FamilyTree'
import { IssuesPanel } from '@/components/IssuesPanel'
import { RegistriesPanel } from '@/components/RegistriesPanel'
import { PdfExportDialog } from '@/components/PdfExportDialog'
import { KosekiFilesPanel } from '@/components/KosekiFilesPanel'
import { mergeFamilyTreeData } from '@/utils/mergeFamilyData'
import { KosekiUploadDialog } from '@/components/KosekiUploadDialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { processFamilyData, FamilyTreeData, ProcessedPerson } from '@/utils/familyDataProcessor'
import { LiveEdit } from '@/utils/liveEdits'

// E2Eの固定データ。実際の戸籍解析で起きうる状況を意図的に含める:
// - 正常な三世代（描画・関係線の基本）
// - 元号の読み違いによる矛盾（親が子より後に生まれている）
// - 西暦に変換できなかった日付
// - 2モデル照合で照合側だけが抽出した人物（人物カードに紐づかない指摘）
const FIXTURE: FamilyTreeData = {
  // 転籍で本籍が変わった状況。人物に本籍を1つだけ持たせると
  // 履歴が失われることを、この2件で検証する
  registries: [
    {
      id: 'r1',
      registered_domicile: '広島県福山市○○町一丁目1番地',
      head_of_family: '阿吹 軍一',
      registry_type: 'revised',
      member_ids: ['oya', 'haha', 'ko1', 'ko2'],
    },
    {
      id: 'r2',
      registered_domicile: '東京都千代田区△△一番地',
      head_of_family: '阿吹 美則',
      registry_type: 'current',
      member_ids: ['ko1'],
    },
  ],
  people: [
    {
      id: 'oya', generation: 1, sex: 'male',
      name: { surname: '阿吹', given_name: '軍一' },
      // 明治30年(1897)を昭和30年(1955)と読み違えた想定
      birth: { original_date: '昭和三十年六月二十九日', date: '1955-06-29', place: '広島県' },
      death: { original_date: null, date: null, place: null },
      relation_to_family_head: '夫',
    },
    {
      id: 'haha', generation: 1, sex: 'female',
      name: { surname: '遠藤', given_name: 'ハナ' },
      birth: { original_date: null, date: '1900-06-01', place: null },
      death: { original_date: null, date: '1969-02-16', place: null },
      relation_to_family_head: '妻',
    },
    {
      id: 'ko1', generation: 2, sex: 'male',
      name: { surname: '阿吹', given_name: '美則' },
      birth: { original_date: null, date: '1925-01-01', place: null },
      death: { original_date: null, date: null, place: null },
      relation_to_family_head: '長男',
    },
    {
      id: 'ko2', generation: 2, sex: 'male',
      name: { surname: '阿吹', given_name: '繁好' },
      birth: { original_date: '大正九年', date: null, place: null },
      death: { original_date: null, date: null, place: null },
      relation_to_family_head: '二男',
      // 記載はあるが判読できなかった項目（要件v1.1 4.4）。空欄との区別を画面で確かめる
      unreadable: ['death_date'],
    },
  ],
  families: [
    {
      id: 'f1', parents: ['oya', 'haha'], children: ['ko1', 'ko2'],
      // 家系図の夫婦の線に婚姻日が出ることを確かめる（和暦と西暦は一致させ、指摘を増やさない）
      marriage_date: { original_date: '大正十三年四月一日', date: '1924-04-01' },
      divorce_date: { original_date: null, date: null },
      relation_type: 'blood',
    },
  ],
  crossCheckIssues: [
    {
      severity: 'warning',
      code: 'cross_person_missing_in_primary',
      // 採用した側に対応する人物がいないため personIds が空になる指摘。
      // 人物カードには出せず、一覧でのみ確認できる
      message: '阿吹 ヨシは照合モデルのみが抽出しました。取りこぼしの可能性があるため確認してください。',
      personIds: [],
    },
  ],
}

export function E2EFixtureClient() {
  const [reviewMode, setReviewMode] = useState(false)
  const [reviewPerson, setReviewPerson] = useState({ ...FIXTURE.people[0], source_file_ids: ['sample'] })
  useEffect(() => setReviewMode(new URLSearchParams(window.location.search).has('review')), [])
  const [draftMode, setDraftMode] = useState(false)
  const [draft, setDraft] = useState<FamilyTreeData>({ people: [], families: [] })
  useEffect(() => setDraftMode(new URLSearchParams(window.location.search).has('draft')), [])
  const initial = processFamilyData(FIXTURE)
  const [selected, setSelected] = useState<ProcessedPerson | null>(null)
  const [focus, setFocus] = useState<{ id: string; requestId: number } | null>(null)
  const [focusCount, setFocusCount] = useState(0)
  const [isPdfOpen, setIsPdfOpen] = useState(false)
  // 取り込み画面。束ね方の表示・並べ替え・貼り付けは画面だけで完結するため、ここで確かめる
  // （「解析」は押さない。押すとアップロードが走るが、フィクスチャはDBにつながっていない）
  const [isUploadOpen, setIsUploadOpen] = useState(false)
  const [exported, setExported] = useState<string | null>(null)
  // 大きい家系図を想定した寸法。A4 1枚では判読できない大きさにしてある
  const contentSize = { width: 2400, height: 1400 }

  // ハイドレーション完了の目印。SSRの時点でボタンは描画されるがクリックは効かないため、
  // これを待たないとE2Eが操作を取りこぼす
  const [isReady, setIsReady] = useState(false)
  useEffect(() => setIsReady(true), [])

  // 他の利用者の「保存前の編集」。実際はRealtimeで届くが、E2Eでは手元で起こして
  // 表示の側だけを検証する（検出できていても画面に出ない、という不具合はここでしか防げない）
  const [presenceEditing, setPresenceEditing] = useState(false)
  // ダブルクリックで編集を開く・カードを動かす操作を数える（DBにつながないため、呼ばれたことだけを見る）
  const [editRequests, setEditRequests] = useState<string[]>([])
  const [positionUpdates, setPositionUpdates] = useState(0)
  const [liveEdits, setLiveEdits] = useState<Map<string, LiveEdit>>(new Map())
  const startLiveEdit = () =>
    setLiveEdits(
      new Map([
        [
          'ko1',
          {
            personId: 'ko1',
            userId: 'other-user',
            label: '花子',
            draft: { givenName: '入力中', birthDate: '1930-03-03' },
            position: { x: 1200, y: 700 },
            at: Date.now(),
          },
        ],
      ])
    )

  if (reviewMode) return <div data-hydrated="true" className="p-4"><FieldEvidenceReview projectId="fixture" person={reviewPerson} files={[{ id:'sample',projectId:'fixture',storagePath:'sample.png',fileName:'架空の原本.png',fileSize:100,mimeType:'image/png',analysisStatus:'success',analysisError:null,analysisModel:null,analyzedAt:null,personCount:1,familyCount:0,createdAt:new Date().toISOString(),documentGroupId:'sample',pageNumber:1 }]} isAdmin canEdit onEdit={()=>{}} onRecord={(_,e)=>setReviewPerson(p=>({...p,field_evidence:mergeFieldEvidence(p.field_evidence,[e])}))} /></div>
  if (draftMode) {
    const processed = processFamilyData(draft)
    return <div data-hydrated={isReady ? 'true' : undefined} className="flex h-screen">
      <aside className="w-80"><KosekiFilesPanel fixedAnalysisModel projectId="fixture" files={[{ id:'sample',projectId:'fixture',storagePath:'sample.pdf',fileName:'架空の確認資料.pdf',fileSize:100,mimeType:'application/pdf',analysisStatus:'pending',analysisError:null,analysisModel:null,analyzedAt:null,personCount:null,familyCount:null,createdAt:new Date().toISOString(),documentGroupId:'sample',pageNumber:1 }]} isLoading={false} canEdit isAdmin onRemove={async()=>{}} onRefresh={async()=>{}} onDataExtracted={data=>setDraft(prev=>mergeFamilyTreeData(prev,data).data)} /></aside>
      <main className="relative flex-1"><FamilyTree persons={processed.persons} families={processed.families} selectedPerson={selected} onPersonSelect={setSelected}/></main>
    </div>
  }

  return (
    <div className="w-screen h-screen flex" data-hydrated={isReady ? 'true' : undefined}>
      <div className="flex-1 relative">
        <FamilyTree
          persons={initial.persons}
          families={initial.families}
          selectedPerson={selected}
          onPersonSelect={setSelected}
          onPersonEdit={person => setEditRequests(prev => [...prev, person.id])}
          onPersonPositionUpdate={() => setPositionUpdates(count => count + 1)}
          focusPerson={focus}
          liveEdits={liveEdits}
          editors={presenceEditing ? [{ userId: 'other-user', label: '花子', canEdit: true, editingPersonId: 'ko1' }] : []}
        />
      </div>
      <aside className="w-80 border-l border-gray-200 bg-white overflow-y-auto" data-testid="sidebar">
        <RegistriesPanel
          registries={FIXTURE.registries ?? []}
          persons={initial.persons}
          onFocusPerson={setSelected}
        />
        <IssuesPanel
          issues={initial.issues}
          persons={initial.persons}
          onFocusPerson={person => {
            setSelected(person)
            const next = focusCount + 1
            setFocusCount(next)
            setFocus({ id: person.id, requestId: next })
          }}
        />
        <div className="px-6 py-3 flex flex-wrap gap-2">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild><Button size="sm">書き出しメニュー</Button></DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem onClick={() => setIsPdfOpen(true)}>PDF書き出し</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" onClick={() => setIsPdfOpen(true)}>PDF書き出し</Button>
          <Button size="sm" variant="outline" data-testid="open-upload" onClick={() => setIsUploadOpen(true)}>
            取り込み画面
          </Button>
          <Button size="sm" variant="outline" data-testid="start-presence-edit" onClick={() => setPresenceEditing(true)}>
            他の利用者が編集画面を開く
          </Button>
          <Button size="sm" variant="outline" data-testid="start-live-edit" onClick={startLiveEdit}>
            他の利用者の編集を開始
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="end-live-edit"
            onClick={() => { setLiveEdits(new Map()); setPresenceEditing(false) }}
          >
            他の利用者の編集を終了
          </Button>
        </div>
        <div className="px-6 pb-3 text-xs text-gray-500" data-testid="exported-options">
          {exported ?? '未書き出し'}
        </div>
        <div
          className="px-6 text-xs text-gray-500"
          data-testid="edit-requests"
          data-edit-requests={editRequests.join(',')}
          data-position-updates={positionUpdates}
        >
          編集の要求: {editRequests.length}件 / 位置の確定: {positionUpdates}回
        </div>
        <div className="px-6 py-3 text-xs text-gray-500" data-testid="selected-person">
          {selected ? `選択中: ${selected.displayName}` : '未選択'}
        </div>
      </aside>

      <KosekiUploadDialog
        orgId="e2e-fixture"
        projectId="e2e-fixture"
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onDataExtracted={() => {}}
        onFilesChanged={() => {}}
      />
      <PdfExportDialog
        open={isPdfOpen}
        onOpenChange={setIsPdfOpen}
        contentSize={contentSize}
        onExport={async options => {
          // 容量や壊れた画像を見逃さないよう、実際のCanvas→PDF出力も通す。
          const { exportTreePdf } = await import('@/utils/exportPdf')
          await exportTreePdf(initial.persons, initial.families, '架空の確認用家系図', 'e2e-tree', options)
          setExported(`${options.paperSize}/${options.orientation}/${options.mode}`)
        }}
      />
    </div>
  )
}
