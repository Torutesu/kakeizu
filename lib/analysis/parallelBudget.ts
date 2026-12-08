import '../server-guard'

/** 同時受付時の与信枠不足で片方を失敗させない。残枠を確認できなければ順次処理する。 */
export async function canStartTwoReadings(): Promise<boolean> {
  if (process.env.OPENROUTER_PRODUCTION_MODEL !== 'google/gemini-4-carbon' || !process.env.OPENROUTER_API_KEY) return false
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
      signal: AbortSignal.timeout(2000), cache: 'no-store',
    })
    if (!response.ok) return false
    const remaining: unknown = (await response.json())?.data?.limit_remaining
    // 出力上限に対する予約は実際の使用額より大きい。固定モデルの比較と同じ余裕を取る。
    return typeof remaining === 'number' && Number.isFinite(remaining) && remaining >= 2.8
  } catch {
    // 鍵の情報や応答本文をログに出さず、通常の送信経路で認証・料金エラーを扱う。
    return false
  }
}
