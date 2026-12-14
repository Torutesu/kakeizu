// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../lib/server-guard', () => ({}))
vi.mock('../../server-guard', () => ({}))
import { anthropicProvider } from './anthropic'

// timeout を明示しないと、SDK が大きな max_tokens を見て送信前に「ストリーミング必須」の例外を投げ、
// Claude への切り替えと2モデル照合が一度も動いていなかった。
// 接続を拒む手元の番地へ向けて、送信の段階まで進む（送信前に例外にならない）ことだけを確かめる。外部へは送らない
const original = { key: process.env.ANTHROPIC_API_KEY, base: process.env.ANTHROPIC_BASE_URL }
afterEach(() => {
  process.env.ANTHROPIC_API_KEY = original.key
  process.env.ANTHROPIC_BASE_URL = original.base
})

describe('anthropicProvider', () => {
  it('大きな max_tokens でも、送信前に例外にならない', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-key'
    process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9'
    const error: unknown = await anthropicProvider
      .analyze({ parts: [{ base64Data: 'AA==', mimeType: 'image/png' }] }, 'claude-test')
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toMatch(/Streaming is required/)
  })
})
