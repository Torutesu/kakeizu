// ブラウザには可否だけを渡し、古い画面からの指定もジョブ取得前に拒否する。
export function hasFixedAnalysisModel() {
  return Boolean(process.env.OPENROUTER_API_KEY || process.env.OPENROUTER_SAMPLE_MODEL || process.env.OPENROUTER_PRODUCTION_MODEL)
}
