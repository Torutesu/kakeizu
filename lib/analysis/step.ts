import { initialFieldEvidence } from '@/utils/fieldEvidence'
import { runKosekiAnalysis, type AnalysisOverride } from './index'
import { planSegments, planPageRecovery, type SegmentProgress } from './segments'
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
/** 分割後だけ最大2領域を並行する。結果の反映順は固定し、成功分と未完了分を分けて保存する。 */
export async function runAnalysisStep(input: AnalysisInput, previous: FamilyTreeData | null, progress: SegmentProgress | null, fileIds: string[], override?: AnalysisOverride): Promise<AnalysisStepResult> {
  const segments = progress?.remaining.slice(0, 2)
  if (!override && progress?.factsMode && !progress.planning && !progress.recovery &&
      segments?.length === 2 && segments.every(segment => segment.layout === 'columns')) {
    const results = await Promise.all(segments.map(segment => runSingleAnalysisStep(input, null, {
      factsMode: true, remaining: [segment], failed: [], completed: 0, total: 1,
    }, fileIds)))
    let data = previous ?? { people: [], families: [] }
    const failed = [...progress.failed]
    let completed = progress.completed
    let stopped = false
    for (const [index, result] of results.entries()) {
      if (result.data) data = mergeFamilyTreeData(data, result.data).data
      if (result.progress?.completed === 1) completed++
      else failed.push(segments[index])
      // 料金制限・送信条件などのエラーでは残りを自動開始しない。
      if (result.progress?.remaining.length) stopped = true
    }
    const remaining = progress.remaining.slice(2)
    return {
      data, progress: { ...progress, remaining, failed, completed },
      continue: !stopped && remaining.length > 0,
      ...((stopped || !remaining.length) && failed.length ? {
        error: `${progress.total}読取単位中${failed.length}領域を読み取れませんでした。成功分は保存しました。未完了の部分は再開できます。`,
      } : {}),
      model: results.find(result => result.model)?.model,
    }
  }
  return runSingleAnalysisStep(input,previous,progress,fileIds,override)
}

/** 通常ページと旧ジョブは1領域ずつ処理し、再開時に既存の切り出し方を変えない。 */
async function runSingleAnalysisStep(input: AnalysisInput, previous: FamilyTreeData | null, progress: SegmentProgress | null, fileIds: string[], override?: AnalysisOverride): Promise<AnalysisStepResult> {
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
  if (progress.recovery) {
    const tiles = await planPageRecovery(input, progress.recovery)
    return {
      data: previous ?? { people: [], families: [] }, continue: true,
      progress: { ...progress, recovery: undefined, remaining: [...progress.remaining, ...tiles], total: progress.total + 3 },
    }
  }
  let remaining = progress.remaining
  let failed = progress.failed
  // 明示的な再開では、失敗領域だけを再試行する。完了領域は再送しない。
  if (!remaining.length && failed.length) { remaining = failed; failed = [] }
  const [segment, ...rest] = remaining
  if (!segment) return { data: previous ?? { people: [], families: [] }, progress }
  const result = await runKosekiAnalysis(input, override, true, segment, progress.factsMode ?? false)
  if (!result.success && !/TIMEOUT|MAX_TOKENS|PROVIDER_ERROR|UNAVAILABLE|NOT_STOPPED|INVALID_SCHEMA/.test(result.error)) return { data: previous ?? { people: [], families: [] }, progress, error: analysisUserMessage(result.error) }
  // 長いページを同じ条件で繰り返さず、一度だけ4領域に分割する。
  // ここでは計画だけ保存し、残り40秒程度の関数内で次のAI処理を始めない。
  if (!result.success && progress.factsMode && segment.tile === -1 && /TIMEOUT|MAX_TOKENS/.test(result.error)) {
    // 既定の四隅分割は画像を調べないため、追加の計画リクエストを挟まない。
    if (process.env.KOSEKI_COLUMN_RECOVERY !== 'true') {
      const tiles = [0, 1, 2, 3].map(tile => ({ ...segment, tile }))
      return { data: previous ?? { people: [], families: [] }, continue: true,
        progress: { ...progress, remaining: [...rest, ...tiles], failed, total: progress.total + 3 } }
    }
    // タイムアウト後にPDFを描画し直す余裕はない。分割計画も次の呼出しへ渡す。
    return { data: previous ?? { people: [], families: [] }, continue: true,
      progress: { ...progress, remaining: rest, failed, recovery: segment } }
  }
  let data = previous ?? { people: [], families: [] }
  if (result.success) {
    const sourced = { ...result.data, people: result.data.people.map(person => ({ ...person,
      field_evidence: initialFieldEvidence(person, fileIds[segment.part], segment.page, segment.tile, segment.layout === 'columns'),
      source_file_ids: [fileIds[segment.part]], source_pages: [{ fileId: fileIds[segment.part], page: segment.page }],
    })) }
    data = mergeFamilyTreeData(data, sourced).data
  } else failed = [...failed, segment]
  const next = { factsMode: progress.factsMode, remaining: rest, failed, completed: progress.completed + (result.success ? 1 : 0), total: progress.total }
  return { data, progress: next, continue: rest.length > 0,
    ...(rest.length === 0 && failed.length ? { error: `${progress.total}読取単位中${failed.length}領域を読み取れませんでした。成功分は下書きに取り込みました。再開すると未完了の部分だけを再試行します。` } : {}),
    model: result.success ? `${result.provider}/${result.model}` : undefined }
}
