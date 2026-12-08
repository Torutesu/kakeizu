// SDKの例外には入力本文やURLが含まれることがある。外へ渡すのは固定の分類だけにする。
export function analysisErrorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  // 料金・認証の失敗は画像の分割で解消しない。一般エラーへまとめると後続領域を送ってしまう。
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null
  if (status === 402 || /\bHTTP 402\b/.test(message)) return 'BILLING_ERROR'
  if (status === 401 || status === 403 || /\bHTTP (401|403)\b/.test(message)) return 'AUTH_ERROR'
  if (/MAX_TOKENS/.test(message)) return 'MAX_TOKENS'
  if (/429|RESOURCE_EXHAUSTED|quota|rate.limit/i.test(message)) return 'RATE_LIMIT'
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(message)) return 'UNAVAILABLE'
  if (/timeout|timed out|AbortError/i.test(message) || (error instanceof Error && error.name === 'AbortError')) return 'TIMEOUT'
  return 'PROVIDER_ERROR'
}
