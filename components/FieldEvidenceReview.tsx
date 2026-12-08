'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog'
import { currentFieldValue, reviewFieldSchema, type FieldEvidence, type ReviewField, type SourceRegion } from '@/utils/fieldEvidence'
import { UNREADABLE_FIELD_LABELS, type PersonData } from '@/utils/familyDataProcessor'
import { canOpenKosekiFile, type KosekiFile } from '@/lib/db/kosekiFiles'

interface Props { projectId: string; person: PersonData; files: KosekiFile[]; isAdmin: boolean; canEdit: boolean; onRecord: (personId: string, evidence: FieldEvidence) => void; onEdit: () => void }
const full = { x: 0, y: 0, width: 1, height: 1 }
export function FieldEvidenceReview({ projectId, person, files, isAdmin, canEdit, onRecord, onEdit }: Props) {
  const sources = files.filter(f => person.source_file_ids?.includes(f.id) && canOpenKosekiFile(f, isAdmin))
  const [open, setOpen] = useState(false), [field, setField] = useState<ReviewField>('birth_date')
  const [fileId, setFileId] = useState(''), [page, setPage] = useState(1), [region, setRegion] = useState<SourceRegion>(full)
  const [zoom, setZoom] = useState(1)
  const [image, setImage] = useState<string | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const record = useRef(onRecord); record.current = onRecord
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])
  useEffect(() => {
    if (!open || !fileId) return
    const abort = new AbortController(); let url: string | null = null
    setImage(null); setError(''); setZoom(1)
    fetch(`/api/review-koseki-field?${new URLSearchParams({ projectId, fileId, page: String(page) })}`, { signal: abort.signal, cache: 'no-store' })
      .then(async r => { if (!r.ok) throw Error((await r.json()).error ?? '原本を開けませんでした。'); return r.blob() })
      .then(blob => { if (!abort.signal.aborted) { url = URL.createObjectURL(blob); setImage(url) } })
      .catch(e => { if (!abort.signal.aborted) setError(e.message) })
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url) }
  }, [open, fileId, page, projectId])
  function start(f: ReviewField, evidence?: FieldEvidence) {
    const id = evidence?.fileId ?? sources[0]?.id
    if (!id) return
    setField(f); setFileId(id); setPage(evidence?.page ?? person.source_pages?.find(p => p.fileId === id)?.page ?? 1)
    setRegion(evidence?.region ?? full); setOpen(true)
  }
  async function review() {
    if (busy || !image) return
    setBusy(true); setError('')
    try {
      const response = await fetch('/api/review-koseki-field', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, fileId, page, field, region }) })
      const result = await response.json()
      if (!response.ok || !result.success) throw Error(result.error ?? '再確認できませんでした。')
      record.current(person.id, result.evidence)
    } catch (e) { setError(e instanceof Error ? e.message : '再確認できませんでした。') }
    finally { setBusy(false) }
  }
  const entries = (person.field_evidence ?? []).filter(e => e.field === field)
  return <section data-field-evidence className="space-y-2 rounded-lg border p-3">
    <h3 className="text-sm font-medium">項目ごとの原本照合</h3>
    <p className="text-xs text-muted-foreground">書類ごとの記載と現在の値を比較します。AIの候補は自動では採用しません。</p>
    <div className="flex flex-wrap gap-1">{reviewFieldSchema.options.map(f => <Button data-field-review-open={f} key={f} size="sm" variant="outline" disabled={!canEdit || !sources.length} onClick={() => start(f)}>{UNREADABLE_FIELD_LABELS[f]}</Button>)}</div>
    {!person.field_evidence?.length && <p className="text-xs text-muted-foreground">以前の結果には項目別の根拠がありません。原本の範囲を指定すると再確認の記録を残せます。</p>}
    {!sources.length && <p className="text-xs text-muted-foreground">参照できる原本がありません。</p>}
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value) }}>
      <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto" data-field-review-dialog>
        <DialogHeader><DialogTitle>{UNREADABLE_FIELD_LABELS[field]}を原本と照合</DialogTitle><DialogDescription>氏名と項目の見出しを含めて範囲を囲んでください。周辺を少し含めて再読取します。初回の読取領域は、項目の正確な位置ではありません。</DialogDescription></DialogHeader>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-sm">原本<select data-review-source className="ml-2 max-w-full rounded border p-2" disabled={busy} value={fileId} onChange={e => { setFileId(e.target.value); setPage(person.source_pages?.find(p => p.fileId === e.target.value)?.page ?? 1); setRegion(full) }}>{sources.map(f => <option key={f.id} value={f.id}>{f.fileName}</option>)}</select></label>
            <label className="block text-sm">ページ<input data-review-page className="ml-2 w-20 rounded border p-2" type="number" min={1} max={files.find(f => f.id === fileId)?.mimeType === 'application/pdf' ? 20 : 1} disabled={busy} value={page} onChange={e => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 1 && n <= 20) { setPage(n); setRegion(full) } }} /></label>
            {image && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={zoom<=1} onClick={()=>setZoom(z=>Math.max(1,z-0.5))}>縮小</Button><Button size="sm" variant="outline" disabled={zoom>=3} onClick={()=>setZoom(z=>Math.min(3,z+0.5))}>拡大</Button><span className="text-sm">{Math.round(zoom*100)}%</span></div>}
            {image ? <div className="max-h-[60vh] overflow-auto border"><div style={{width:`${zoom*100}%`}} className="relative touch-none select-none" data-review-canvas onPointerDown={e => {
              if (busy) return
              const r = e.currentTarget.getBoundingClientRect(); drag.current = { x: (e.clientX-r.left)/r.width, y: (e.clientY-r.top)/r.height }; e.currentTarget.setPointerCapture(e.pointerId)
            }} onPointerMove={e => {
              if (!drag.current || busy) return
              const r = e.currentTarget.getBoundingClientRect(), x = Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)), y = Math.max(0,Math.min(1,(e.clientY-r.top)/r.height)), d = drag.current
              if (Math.abs(x-d.x)>=0.01 && Math.abs(y-d.y)>=0.01) setRegion({x:Math.min(x,d.x),y:Math.min(y,d.y),width:Math.abs(x-d.x),height:Math.abs(y-d.y)})
            }} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
              {/* 認証済みの原本を短命のBlob URLで表示し、公開画像最適化へ渡さない。 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image} alt="照合する戸籍のページ" draggable={false} className="block w-full" />
              <div className="pointer-events-none absolute border-2 border-emerald-600 bg-emerald-400/15" style={{left:`${region.x*100}%`,top:`${region.y*100}%`,width:`${region.width*100}%`,height:`${region.height*100}%`}} />
            </div></div> : <p className="text-sm">{error ? '原本を表示できません。' : '原本を読み込んでいます…'}</p>}
            <fieldset disabled={busy} className="grid grid-cols-4 gap-1"><legend className="text-xs">選択範囲（%・キーボードでも指定できます）</legend>{(['x','y','width','height'] as const).map((key,i) => <label key={key} className="text-xs">{['左','上','幅','高さ'][i]}<input aria-label={`範囲${key}`} type="number" min={0} max={100} value={Math.round(region[key]*100)} className="w-full rounded border p-1" onChange={e => { const n=Number(e.target.value)/100; if (!Number.isFinite(n)) return; const next={...region,[key]:Math.max(key==='width'||key==='height'?0.01:0,Math.min(1,n))}; next.width=Math.min(next.width,1-next.x); next.height=Math.min(next.height,1-next.y); if(next.width>=0.01&&next.height>=0.01)setRegion(next) }} /></label>)}</fieldset>
            {region.width*region.height>0.6 && <p className="text-sm text-amber-800">氏名と該当項目を含む範囲を指定してください。ページ全体の再送は行いません。</p>}
            <Button data-review-run disabled={busy || !image || !canEdit || region.width*region.height>0.6} onClick={review}>{busy ? '指定項目を読み取っています…' : 'この範囲の項目だけ再読取'}</Button>
            <p className="text-xs text-muted-foreground">1回のAI利用料が発生します。結果が出るまでこの画面を開いてください。自動再試行はしません。</p>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          </div>
          <div className="space-y-3">
            <div data-review-current className="rounded border p-3"><p className="text-sm font-medium">現在の値</p><p>{currentFieldValue(person,field) ?? '未記載'}</p>{person.unreadable?.includes(field) && <p className="text-xs text-amber-800">判読保留</p>}</div>
            {entries.map(e => <div data-field-evidence-entry key={e.id} className="space-y-1 rounded border p-3 text-sm">
              <p className="font-medium">{files.find(f=>f.id===e.fileId)?.fileName ?? '参照元の書類'}・{e.page}ページ</p>
              <p className="text-xs text-muted-foreground">{e.kind==='review'?'指定範囲の再読取（原本照合前）':'初回の転記候補（原本照合前）'}</p>
              {e.kind==='extraction' ? <p>{e.value ?? '判読不能'}{e.uncertain?'（保留）':''}</p> : <><p>{e.result?.note}</p>{!e.result?.candidates.length && <p>候補を読み取れませんでした。</p>}{e.result?.candidates.map((c,i)=><div key={i} className="mt-2 border-l-2 pl-2"><p>{c.subject || '人物不明'}：{c.value ?? '判読不能'}{c.uncertain?'（保留）':''}</p><blockquote className="text-xs">記載の候補：{c.quote || '根拠なし'}</blockquote></div>)}</>}
              <Button size="sm" variant="outline" disabled={busy || !sources.some(f=>f.id===e.fileId)} onClick={()=>start(field,e)}>この記録の範囲を表示</Button>
            </div>)}
            {!entries.length && <p className="text-sm text-muted-foreground">この項目の照合記録はまだありません。</p>}
            <Button data-review-edit-person variant="outline" disabled={busy || !canEdit} onClick={()=>{setOpen(false);onEdit()}}>原本を確認して人物を編集</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </section>
}
