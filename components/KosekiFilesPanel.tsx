'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { FileText, Download, Trash2, RefreshCw, Loader2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { useConfirm } from '../hooks/useConfirm'
import {
  KosekiFile,
  createKosekiFileUrl,
  isRetentionExpired,
  canOpenKosekiFile,
  KOSEKI_RETENTION_DAYS,
} from '../lib/db/kosekiFiles'
import { analyzeStoredKoseki, AnalyzeOptions } from '../lib/gemini'
import { FamilyTreeData } from '../utils/familyDataProcessor'

// 再解析で選べるモデル（既定チェーン＋各プロバイダの推奨モデル）。
// モデル選定の根拠と比較手順は docs/MODEL_RESEARCH.md / docs/BENCHMARK_GUIDE.md を参照。
const REANALYZE_CHOICES: Array<{ label: string; options?: AnalyzeOptions }> = [
  { label: '続きから取り込む（保存済み結果を優先）' },
  { label: '既定モデルで新しく解析（再課金）', options: { force: true } },
  { label: 'Gemini 3.1 Pro', options: { provider: 'gemini' } },
  { label: 'Claude Opus 5', options: { provider: 'anthropic' } },
  { label: 'GPT-5.2', options: { provider: 'openai' } },
]

interface KosekiFilesPanelProps {
  projectId: string
  fixedAnalysisModel?: boolean
  loadError?: string | null
  files: KosekiFile[]
  isLoading: boolean
  canEdit: boolean
  /** 管理者は保管期間を過ぎた原本も扱える（要件v1.1 4.8） */
  isAdmin: boolean
  onRemove: (file: KosekiFile) => Promise<void>
  onRefresh: () => Promise<void>
  onDataExtracted: (data: FamilyTreeData) => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

/**
 * 案件に保存された戸籍ファイルの一覧。
 * 解析済みファイルの再解析・ダウンロード（署名付きURL）・削除ができる。
 */
export function KosekiFilesPanel({
  projectId,
  fixedAnalysisModel,
  loadError,
  files,
  isLoading,
  canEdit,
  isAdmin,
  onRemove,
  onRefresh,
  onDataExtracted,
}: KosekiFilesPanelProps) {
  const [busyFileId, setBusyFileId] = useState<string | null>(null)
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; failed: number } | null>(null)
  const [pageProgress, setPageProgress] = useState<{ completed: number; total: number } | null>(null)
  const acceptPartial = (data: FamilyTreeData, progress?: { completed: number; total: number }) => {
    if (data.people.length || data.families.length) onDataExtracted(data)
    if (progress) setPageProgress(progress)
  }
  const { confirm, confirmDialog } = useConfirm()
  // 画面を離れたら進捗の照会を止める。止めないと離れた後も最長6時間照会し続け、
  // 取り込み先の無い結果を「取り込みました」と知らせていた（解析そのものはサーバーで続く）
  const leaveRef = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    leaveRef.current = controller
    return () => controller.abort()
  }, [])

  const handleDownload = async (file: KosekiFile) => {
    setBusyFileId(file.id)
    try {
      const url = await createKosekiFileUrl(file)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ファイルを開けませんでした')
    } finally {
      setBusyFileId(null)
    }
  }

  const handleReanalyze = async (file: KosekiFile, options?: AnalyzeOptions) => {
    if ((options?.force || options?.provider) && !await confirm({
      title: '新しく解析しますか？',
      description: '再度料金が発生します。保存済みの解析結果が置き換わり、失敗時にも以前の結果を再利用できなくなる場合があります。通常は「続きから取り込む」を選んでください。',
      confirmLabel: '新しく解析する',
      destructive: true,
    })) return
    setBusyFileId(file.id)
    setPageProgress(null)
    try {
      const result = await analyzeStoredKoseki(projectId, file.id, options, acceptPartial, leaveRef.current?.signal)
      if (result.aborted) return
      await onRefresh()
      if (result.data) onDataExtracted(result.data)
      if (result.success && result.data) {
        toast.success(`取り込みました（${result.data.people.length}人）`)
      } else {
        toast.error(result.error ?? '再解析に失敗しました')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '再解析に失敗しました')
    } finally {
      setBusyFileId(null)
    }
  }

  const handleResumeAll = async () => {
    const groups = [...new Map(files.filter(file => canOpenKosekiFile(file, isAdmin)).map(file => [file.documentGroupId, file])).values()]
    const accepted = await confirm({ title: `${groups.length}通の下書きを順に取り込みますか？`,
      description: '保存済みの解析結果は再利用します。結果がない書類はAIで解析するため料金が発生します。既存の手入力を優先して追加します。開始済みの解析は画面を閉じても続きますが、残りの書類は再度この操作で再開してください。', confirmLabel: '順に取り込む' })
    if (!accepted) return
    setBusyFileId('batch')
    setBatchProgress({ done: 0, total: groups.length, failed: 0 })
    let failed = 0, done = 0
    try {
      for (const file of groups) {
        setPageProgress(null)
        const result = await analyzeStoredKoseki(projectId, file.id, undefined, acceptPartial, leaveRef.current?.signal)
        if (result.aborted) return
        if (result.data) onDataExtracted(result.data)
        if (!result.success) failed++
        done++
        setBatchProgress({ done, total: groups.length, failed })
        await onRefresh()
      }
      if (failed) toast.error(`${failed}通を取り込めませんでした。各書類の状態を確認してください。`)
      else toast.success(`${groups.length}通の下書きを取り込みました。原本と照合してください。`)
    } catch {
      toast.error('取り込みを中断しました。保存済み結果から再開できます。')
    } finally { setBusyFileId(null) }
  }

  const handleRemove = async (file: KosekiFile, groupPageCount: number) => {
    const confirmed = await confirm({
      title: `「${file.fileName}」を削除しますか？`,
      description:
        groupPageCount > 1
          ? `この書類は${groupPageCount}枚で1通の戸籍として読み取ります。1枚だけ削除すると、` +
            '次の再解析ではその枚が欠けたまま読み取られます。' +
            'ファイルの実体も削除され、元に戻せません。取り込み済みの家系図データは残ります。'
          : 'ファイルの実体も削除され、元に戻せません。取り込み済みの家系図データは残ります。',
      confirmLabel: '削除する',
      destructive: true,
    })
    if (!confirmed) return
    setBusyFileId(file.id)
    try {
      await onRemove(file)
      toast.success('ファイルを削除しました')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '削除に失敗しました')
    } finally {
      setBusyFileId(null)
    }
  }

  if (loadError) return (
    <div className="p-5 border-b border-border" role="alert" data-files-error>
      <p className="mb-2 text-sm">戸籍一覧を取得できません。重複登録を防ぐため、一覧を再取得してください。</p>
      <Button size="sm" variant="outline" onClick={onRefresh}>一覧を再取得</Button>
    </div>
  )

  return (
    <div className="p-5 border-b border-border">
      {confirmDialog}
      <h3 className="text-sm font-medium text-foreground mb-3">
        戸籍ファイル{files.length > 0 && `（${files.length}件）`}
      </h3>

      {files.length > 0 && <p className="mb-3 text-xs text-muted-foreground">読めたページから下書きに反映します。不明点は原本で確認してください。画面を閉じると開始済みの処理まで保存されます。残りは「続きから取り込む」で再開できます。</p>}
      {canEdit && files.length > 0 && <Button data-resume-koseki-all className="mb-3" size="sm" variant="outline" disabled={busyFileId !== null || isLoading} onClick={handleResumeAll}>{busyFileId === 'batch' ? '順に取り込み中…' : '全書類の下書きを順に取り込む'}</Button>}
      {busyFileId && pageProgress && <p data-analysis-pages data-completed={pageProgress.completed} data-total={pageProgress.total} className="mb-3 text-xs">{pageProgress.total}読取単位中 {pageProgress.completed}単位完了（難読ページは分割）。読めた内容を下書きへ反映しています。</p>}
      {batchProgress && <p data-batch-progress data-completed={batchProgress.done} data-failed={batchProgress.failed} className="mb-3 text-sm">{batchProgress.total}通中 {batchProgress.done}通処理済み・成功 {batchProgress.done - batchProgress.failed}通・失敗 {batchProgress.failed}通</p>}
      {isLoading ? (
        <div className="flex justify-center py-4">
          <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
        </div>
      ) : files.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          アップロードされた戸籍ファイルはまだありません。
        </p>
      ) : (
        <div className="space-y-2">
          {files.map((file, index) => {
            // 束（1通の戸籍を複数枚に分けたもの）は、先頭の1枚にまとめて表示する
            const groupFiles = files.filter(f => f.documentGroupId === file.documentGroupId)
            const isGrouped = groupFiles.length > 1
            const isFirstOfGroup =
              files.findIndex(f => f.documentGroupId === file.documentGroupId) === index
            const expired = isRetentionExpired(file)
            const canOpen = canOpenKosekiFile(file, isAdmin)
            return (
            <div
              key={file.id}
              className="border border-border rounded-xl bg-muted p-4"
              data-koseki-file={file.id}
              data-expired={expired ? 'true' : 'false'}
              data-can-open={canOpen ? 'true' : 'false'}
              data-group-id={file.documentGroupId}
              data-page-number={file.pageNumber}
            >
              <div className="flex items-start gap-2">
                <FileText className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-foreground truncate" title={file.fileName}>
                    {file.fileName}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <span className="text-xs text-muted-foreground">{formatSize(file.fileSize)}</span>
                    {file.analysisStatus === 'success' && (!isGrouped || isFirstOfGroup) && (
                      <Badge
                        variant="secondary"
                        className="text-xs"
                        title={file.analysisModel ? `解析モデル: ${file.analysisModel}` : undefined}
                      >
                        {file.personCount ?? 0}人を抽出
                        {isGrouped && `（${groupFiles.length}枚まとめて）`}
                      </Badge>
                    )}
                    {file.analysisStatus === 'failed' && (
                      <Badge variant="destructive" className="text-xs">解析失敗</Badge>
                    )}
                    {file.analysisStatus === 'pending' && (
                      <Badge variant="outline" className="text-xs">未解析</Badge>
                    )}
                    {expired && (
                      <Badge
                        variant="outline"
                        className="text-xs border-amber-300 text-amber-700"
                        title={`取り込みから${KOSEKI_RETENTION_DAYS}日を過ぎています`}
                      >
                        保管期間切れ
                      </Badge>
                    )}
                    {isGrouped && (
                      <Badge
                        variant="outline"
                        className="text-xs border-blue-300 text-primary"
                        title={`1通の戸籍として${groupFiles.length}枚まとめて読み取ります`}
                      >
                        1通{groupFiles.length}枚中 {file.pageNumber}枚目
                      </Badge>
                    )}
                  </div>
                  {file.analysisStatus === 'failed' && file.analysisError && (
                    <p className="text-xs text-red-600 mt-1 line-clamp-2">{file.analysisError}</p>
                  )}
                  {expired && !canOpen && (
                    <p className="text-xs text-amber-700 mt-1">
                      保管期間（取り込みから{KOSEKI_RETENTION_DAYS}日）を過ぎたため、原本を開けません。
                      取り込み済みの家系図データは引き続き編集できます。
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 mt-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  title={canOpen ? 'ダウンロード' : `保管期間（${KOSEKI_RETENTION_DAYS}日）を過ぎているため開けません`}
                  disabled={busyFileId !== null || !canOpen}
                  onClick={() => handleDownload(file)}
                >
                  <Download className="w-3.5 h-3.5" />
                </Button>
                {/* 再解析は束ごとに1回でよいため、先頭の1枚にだけ出す */}
                {canEdit && canOpen && (!isGrouped || isFirstOfGroup) && (
                  // ロックを確認ダイアログだけに任せ、取消後の操作不能を防ぐ。
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2"
                        data-reanalyze-menu
                        title={
                          isGrouped
                            ? `${groupFiles.length}枚の取り込み・再解析`
                            : '取り込み・再解析'
                        }
                        disabled={busyFileId !== null}
                      >
                        {busyFileId === file.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuLabel className="text-xs">取り込み・再解析</DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      {REANALYZE_CHOICES.filter(choice => !fixedAnalysisModel || !choice.options?.provider).map(choice => (
                        <DropdownMenuItem
                          key={choice.label}
                          data-analysis-choice={choice.options?.provider ?? (choice.options?.force ? 'force' : 'resume')}
                          onClick={() => handleReanalyze(file, choice.options)}
                        >
                          {choice.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {/* 削除は1枚ずつできる（束の一部だけ撮り直す場合があるため） */}
                {canEdit && canOpen && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-red-500 hover:text-red-700"
                    title="削除"
                    disabled={busyFileId !== null}
                    onClick={() => handleRemove(file, groupFiles.length)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>
            </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
