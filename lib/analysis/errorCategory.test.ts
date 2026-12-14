import { describe, expect, it } from 'vitest'
import { analysisErrorCategory } from './errorCategory'
import { analysisUserMessage } from './userMessage'

describe('機微情報を除いたエラー分類', () => {
  it.each([
    ['MAX_TOKENS 私的な入力', 'MAX_TOKENS', '不完全な結果'],
    ['429 私的な入力', 'RATE_LIMIT', '利用上限'],
    ['HTTP 402 私的な入力', 'BILLING_ERROR', '料金・利用枠'],
    ['HTTP 401 私的な入力', 'AUTH_ERROR', '接続設定'],
    ['HTTP 403 私的な入力', 'AUTH_ERROR', '接続設定'],
    ['503 私的な入力', 'UNAVAILABLE', '混み合っています'],
    ['timed out 私的な入力', 'TIMEOUT', '時間内'],
    ['私的な入力', 'PROVIDER_ERROR', 'AIで読み取れませんでした'],
  ])('分類後も利用者への案内が失われない: %s', (input, category, hint) => {
    expect(analysisErrorCategory(new Error(input))).toBe(category)
    expect(analysisUserMessage(`すべての解析プロバイダが失敗しました: ${category}`)).toContain(hint)
  })
  it('非Errorや中断例外の本文を返さない', () => {
    expect(analysisErrorCategory({ detail: '私的な入力' })).toBe('PROVIDER_ERROR')
    expect(analysisErrorCategory({ status: 402, detail: '私的な入力' })).toBe('BILLING_ERROR')
    const abort = new Error('私的な入力')
    abort.name = 'AbortError'
    expect(analysisErrorCategory(abort)).toBe('TIMEOUT')
  })
  it('JSONの解析失敗の位置の数字を、利用上限や混雑と取り違えない', () => {
    const position = new Error('Unexpected token in JSON at position 1429 (line 1 column 15030)')
    expect(analysisErrorCategory(position)).toBe('PROVIDER_ERROR')
    expect(analysisErrorCategory(new Error('東京都千代田区1503番地'))).toBe('PROVIDER_ERROR')
    expect(analysisErrorCategory({ status: 429 })).toBe('RATE_LIMIT')
    expect(analysisErrorCategory(new Error('HTTP 503'))).toBe('UNAVAILABLE')
  })
})
