import { initialFieldEvidence } from '@/utils/fieldEvidence'
import { runKosekiAnalysis, type AnalysisOverride } from './index'
import { planSegments, planPageRecovery, planRuledRecovery, type SegmentProgress } from './segments'
import { analysisUserMessage } from './userMessage'
import { mergeFamilyTreeData } from '@/utils/mergeFamilyData'
import type { FamilyTreeData } from '@/utils/familyDataProcessor'
import type { AnalysisInput } from './types'
import { canStartTwoReadings } from './parallelBudget'

export interface AnalysisStepResult {
  data?: FamilyTreeData
  progress?: SegmentProgress
  continue?: boolean
  error?: string
  model?: string
}
/** 新規のページ計画は最大2ページを並行する。AIの入力・出力は変えず、待ち時間だけを重ねる。 */
export async function runAnalysisStep(input: AnalysisInput, previous: FamilyTreeData | null, progress: SegmentProgress | null, fileIds: string[], override?: AnalysisOverride, startBefore?: number): Promise<AnalysisStepResult> {
  // 計画だけで原本を再取得しない。260秒のAI待機と保存に余裕がない時は従来どおり計画を引き継ぐ。
  if (startBefore !== undefined && !progress && !override && process.env.OPENROUTER_PRODUCTION_MODEL === 'google/gemini-4-carbon') {
    const planned = await runSingleAnalysisStep(input, previous, null, fileIds)
    if (!planned.progress?.remaining.length || performance.now() >= startBefore) return planned
    progress = planned.progress
  }
  const segments = progress?.remaining.slice(0, 2)
  // 再開中の旧ジョブは元の順次処理を維持する。実験の縦分割計画も従来どおりに扱う。
  const wholePages = progress?.parallelWholePages && process.env.KOSEKI_COLUMN_RECOVERY !== 'true' && segments?.every(segment => segment.tile === -1 && segment.layout !== 'plan-ruled')
  if (!override && progress?.factsMode && !progress.planning && !progress.recovery &&
      segments?.length === 2 && (wholePages || segments.every(segment => segment.layout === 'columns')) && await canStartTwoReadings()) {
    const results = await Promise.all(segments.map(segment => runSingleAnalysisStep(input, null, {
      factsMode: true, ruledRecovery: progress.ruledRecovery, remaining: [segment], failed: [], completed: 0, total: 1,
    }, fileIds)))
    let data = previous ?? { people: [], families: [] }
    const failed = [...progress.failed]
    let completed = progress.completed
    let total = progress.total
    const recovery = [] as typeof segments
    let stopped = false
    for (const [index, result] of results.entries()) {
      if (result.data) data = mergeFamilyTreeData(data, result.data).data
      if (result.progress?.completed === 1) completed++
      else if (result.continue && result.progress?.remaining.length) {
        // 全ページの時間切れは一度だけ分割。成功した相方のページは再送しない。
        recovery.push(...result.progress.remaining)
        total += result.progress.total - 1
      } else failed.push(segments[index])
      // 料金制限・送信条件などのエラーでは残りを自動開始しない。
      if (result.progress?.remaining.length && !result.continue) stopped = true
    }
    const remaining = [...progress.remaining.slice(2), ...recovery]
    return {
      data, progress: { ...progress, remaining, failed, completed, total },
      continue: !stopped && remaining.length > 0,
      // 料金・認証などで止めたときは、その理由（利用者が対処できる案内）をそのまま出す。
      // 件数だけの文に置き換えると、何をすれば再開できるかが分からなかった
      ...(stopped && results.find(result => result.error)?.error ? {
        error: results.find(result => result.error)!.error,
      } : (stopped || !remaining.length) && failed.length ? {
        error: `${total}読取単位中${failed.length}領域を読み取れませんでした。成功分は保存しました。未完了の部分は再開できます。`,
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
  if (segment.layout === 'plan-ruled') {
    const recovery = await planRuledRecovery(input, segment)
    return { data: previous ?? { people: [], families: [] }, continue: true,
      progress: { ...progress, remaining: [...rest, ...recovery], failed, total: progress.total + recovery.length - 1 } }
  }
  const result = await runKosekiAnalysis(input, override, true, segment, progress.factsMode ?? false)
  if (!result.success && !/TIMEOUT|MAX_TOKENS|PROVIDER_ERROR|UNAVAILABLE|NOT_STOPPED|INVALID_SCHEMA|INVALID_JSON/.test(result.error)) return { data: previous ?? { people: [], families: [] }, progress, error: analysisUserMessage(result.error) }
  // 長いページを同じ条件で繰り返さず、一度だけ4領域に分割する。
  // ここでは計画だけ保存し、残り40秒程度の関数内で次のAI処理を始めない。
  if (!result.success && progress.factsMode && segment.tile === -1 && /TIMEOUT|MAX_TOKENS/.test(result.error)) {
    if (progress.ruledRecovery && segment.layout !== 'ruled' && process.env.KOSEKI_COLUMN_RECOVERY !== 'true') {
      // PDFの展開は次のリクエストへ渡す。並行中もページごとの計画を残せるようキューに保存する。
      return { data: previous ?? { people: [], families: [] }, continue: true,
        progress: { ...progress, remaining: [...rest, { ...segment, layout: 'plan-ruled' }], failed } }
    }
    // 既定の四隅分割は画像を調べないため、追加の計画リクエストを挟まない。
    if (process.env.KOSEKI_COLUMN_RECOVERY !== 'true') {
      const tiles = [0, 1, 2, 3].map(tile => ({ part: segment.part, page: segment.page, tile }))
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
  const next = { factsMode: progress.factsMode, parallelWholePages: progress.parallelWholePages, ruledRecovery: progress.ruledRecovery, remaining: rest, failed, completed: progress.completed + (result.success ? 1 : 0), total: progress.total }
  return { data, progress: next, continue: rest.length > 0,
    ...(rest.length === 0 && failed.length ? { error: `${progress.total}読取単位中${failed.length}領域を読み取れませんでした。成功分は下書きに取り込みました。再開すると未完了の部分だけを再試行します。` } : {}),
    model: result.success ? `${result.provider}/${result.model}` : undefined }
}
