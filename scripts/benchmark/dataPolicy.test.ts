// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assertBenchmarkDataPolicy } from './dataPolicy'

const sample = { mimeType: 'application/pdf', base64Data: readFileSync('e2e/live/fixtures/koseki-sample/a_zenbu_jiko.pdf').toString('base64') }
const other = { mimeType: 'application/pdf', base64Data: Buffer.from('架空の未許可入力').toString('base64') }
describe('ベンチマークの送信条件', () => {
  it('ローカルでも確認フラグなしでは送れない', () => {
    expect(() => assertBenchmarkDataPolicy({ parts: [other] }, { NODE_ENV: 'development' })).toThrow('AI_NO_TRAINING_CONFIRMED')
  })
  it('学習不使用を確認した入力を通す', () => {
    expect(() => assertBenchmarkDataPolicy({ parts: [other] }, { AI_NO_TRAINING_CONFIRMED: 'true' })).not.toThrow()
  })
  it('無料キーの見本比較では原本の全バイトを検査する', () => {
    expect(() => assertBenchmarkDataPolicy({ parts: [sample] }, { AI_SAMPLE_ONLY: 'true' })).not.toThrow()
    expect(() => assertBenchmarkDataPolicy({ parts: [sample, other] }, { AI_SAMPLE_ONLY: 'true', AI_NO_TRAINING_CONFIRMED: 'true' })).toThrow('見本限定')
  })
  it('見本の追記・偽装形式・空入力を通さない', () => {
    for (const parts of [[{ ...sample, base64Data: Buffer.concat([Buffer.from(sample.base64Data, 'base64'), Buffer.from('extra')]).toString('base64') }], [{ ...sample, mimeType: 'image/png' }], []]) {
      expect(() => assertBenchmarkDataPolicy({ parts }, { AI_SAMPLE_ONLY: 'true' })).toThrow('見本限定')
    }
  })
})
