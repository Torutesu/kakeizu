// SDKの例外には入力本文やURLが含まれることがある。外へ渡すのは固定の分類だけにする。
export function analysisErrorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (/MAX_TOKENS/.test(message)) return 'MAX_TOKENS'
  if (/429|RESOURCE_EXHAUSTED|quota|rate.limit/i.test(message)) return 'RATE_LIMIT'
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(message)) return 'UNAVAILABLE'
  if (/timeout|timed out|AbortError/i.test(message) || (error instanceof Error && error.name === 'AbortError')) return 'TIMEOUT'
  return 'PROVIDER_ERROR'
}
