import { runKosekiAnalysis, type AnalysisOverride } from './index'
import { planSegments, type SegmentProgress } from './segments'
import { analysisUserMessage } from './userMessage'
import { mergeFamilyTreeData } from '@/utils/mergeFamilyData'
import type { FamilyTreeData } from '@/utils/familyDataProcessor'
import type { AnalysisInput } from './types'

export interface AnalysisStepResult {
  data?: FamilyTreeData
  progress?: SegmentProgress
  continue?: boolean
  error?: string
  model?: string
}
/** 1回の関数では1領域だけ読む。失敗した領域を成功扱いにせず、後から再試行できるよう残す。 */
export async function runAnalysisStep(input: AnalysisInput, previous: FamilyTreeData | null, progress: SegmentProgress | null, fileIds: string[], override?: AnalysisOverride): Promise<AnalysisStepResult> {
  if (!progress && !override && process.env.OPENROUTER_PRODUCTION_MODEL) {
    // 最初からページ単位の記載抽出を計画し、全体の推論完了を待たない。
    return { data: previous ?? { people: [], families: [] }, progress: await planSegments(input, true), continue: true }
  }
  if (!progress) {
    const result = await runKosekiAnalysis(input, override, true)
    if (result.success) return { data: result.data, model: `${result.provider}/${result.model}` }
    // 送信条件・権限・料金制限などの失敗は、入力の変換で迂回しない。
    if (!override && process.env.OPENROUTER_PRODUCTION_MODEL && /TIMEOUT|MAX_TOKENS/.test(result.error)) {
      // タイムアウト直後にPDFを展開すると300秒を超えるため、計画も次の呼出しへ分ける。
      return { data: { people: [], families: [] }, progress: { planning: true, remaining: [], failed: [], completed: 0, total: 0 }, continue: true }
    }
    return { error: analysisUserMessage(result.error) }
  }
  if (progress.planning) return { data: previous ?? { people: [], families: [] }, progress: await planSegments(input), continue: true }
  let remaining = progress.remaining
  let failed = progress.failed
  // 明示的な再開では、失敗領域だけを再試行する。完了領域は再送しない。
  if (!remaining.length && failed.length) { remaining = failed; failed = [] }
  const [segment, ...rest] = remaining
  if (!segment) return { data: previous ?? { people: [], families: [] }, progress }
  const result = await runKosekiAnalysis(input, override, true, segment, progress.factsMode ?? false)
  if (!result.success && !/TIMEOUT|MAX_TOKENS|PROVIDER_ERROR|UNAVAILABLE|NOT_STOPPED|INVALID_SCHEMA/.test(result.error)) return { data: previous ?? { people: [], families: [] }, progress, error: analysisUserMessage(result.error) }
  let data = previous ?? { people: [], families: [] }
  if (result.success) {
    const sourced = { ...result.data, people: result.data.people.map(person => ({ ...person,
      source_file_ids: [fileIds[segment.part]], source_pages: [{ fileId: fileIds[segment.part], page: segment.page }],
    })) }
    data = mergeFamilyTreeData(data, sourced).data
  } else failed = [...failed, segment]
  const next = { factsMode: progress.factsMode, remaining: rest, failed, completed: progress.completed + (result.success ? 1 : 0), total: progress.total }
  return { data, progress: next, continue: rest.length > 0,
    ...(rest.length === 0 && failed.length ? { error: `${progress.total}${progress.factsMode ? 'ページ' : '領域'}中${failed.length}${progress.factsMode ? 'ページ' : '領域'}を読み取れませんでした。成功分は下書きに取り込みました。再開すると未完了の部分だけを再試行します。` } : {}),
    model: result.success ? `${result.provider}/${result.model}` : undefined }
}
