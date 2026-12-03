import { isBundledSample } from '../../lib/analysis/sampleOnly'
import type { AnalysisInput } from '../../lib/analysis/types'

// CLIも公開APIと同じく送信前に検査する。ローカル実行を理由に実データを通さない。
// 比較ではモデルを明示するため、見本限定でもモデルの固定は行わない。
export function assertBenchmarkDataPolicy(
  input: AnalysisInput,
  env: Record<string, string | undefined>
): void {
  if (env.AI_SAMPLE_ONLY === 'true') {
    if (!isBundledSample(input)) throw new Error('見本限定のため、同梱見本と一致しない入力は送信できません。')
    return
  }
  if (env.AI_NO_TRAINING_CONFIRMED !== 'true') {
    throw new Error('AI_NO_TRAINING_CONFIRMED=true または AI_SAMPLE_ONLY=true が必要です。')
  }
}
