// SDKの例外には入力本文やURLが含まれることがある。外へ渡すのは固定の分類だけにする。
export function analysisErrorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  // 料金・認証の失敗は画像の分割で解消しない。一般エラーへまとめると後続領域を送ってしまう。
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 402 || /\bHTTP 402\b/.test(message)) return 'BILLING_ERROR'
  if (status === 401 || status === 403 || /\bHTTP (401|403)\b/.test(message)) return 'AUTH_ERROR'
  if (/MAX_TOKENS/.test(message)) return 'MAX_TOKENS'
  // 状態番号は単独の語としてだけ見る。「position 1429」のような位置の数字（JSONの解析失敗など）を
  // 利用上限と取り違えると、再試行されずに解析全体が止まっていた
  if (status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate.limit/i.test(message)) return 'RATE_LIMIT'
  if (status === 503 || /\b503\b|UNAVAILABLE|high demand|overloaded/i.test(message)) return 'UNAVAILABLE'
  if (/timeout|timed out|AbortError/i.test(message) || (error instanceof Error && error.name === 'AbortError')) return 'TIMEOUT'
  return 'PROVIDER_ERROR'
}
