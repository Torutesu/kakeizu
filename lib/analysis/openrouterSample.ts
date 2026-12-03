import '../server-guard'
import { zodResponseFormat } from 'openai/helpers/zod'
import { KOSEKI_SYSTEM_INSTRUCTION, KOSEKI_TASK_PROMPT } from '../koseki-prompt'
import { kosekiResultSchema } from './schema'
import { isBundledSample } from './sampleOnly'
import { sanitizeFamilyTreeData } from './sanitize'
import { analysisErrorCategory } from './errorCategory'
import { AnalysisInput, AnalysisOutcome } from './types'

export const OPENROUTER_SAMPLE_MODELS = [
  'google/gemini-4-carbon',
  'google/gemini-3.1-pro-preview',
  'google/gemini-3-flash-preview',
] as const

/** 見本での比較だけを許可する。通常の戸籍や他社への代替送信には使わない。 */
export async function runOpenRouterSample(input: AnalysisInput): Promise<AnalysisOutcome> {
  if (process.env.AI_SAMPLE_ONLY !== 'true' || !isBundledSample(input)) {
    return { success: false, error: 'OpenRouterでの確認は同梱の見本だけに限定しています。' }
  }
  const model = process.env.OPENROUTER_SAMPLE_MODEL ?? ''
  if (!OPENROUTER_SAMPLE_MODELS.some(allowed => allowed === model)) {
    return { success: false, error: '見本確認用のモデル設定が無効です。' }
  }
  const apiKey = process.env.OPENROUTER_API_KEY
  if (!apiKey) return { success: false, error: '見本確認用のAPIキーが設定されていません。' }
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(240_000),
      body: JSON.stringify({
        model,
        stream: false,
        // 思考の深さは指定せずモデル既定。出力の暴走だけを制限する。
        max_tokens: 32768,
        temperature: 0,
        provider: {
          only: ['google-vertex'],
          allow_fallbacks: false,
          require_parameters: true,
          data_collection: 'deny',
          // Google Vertexは安全対策目的の保持を許す場合がある。完全な無保持とは扱わない。
          zdr: true,
          max_price: { prompt: 4, completion: 20 },
        },
        // 未対応時に外部OCRへ転送する既定動作を避ける。
        plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }],
        response_format: zodResponseFormat(kosekiResultSchema, 'koseki_result'),
        messages: [
          { role: 'system', content: KOSEKI_SYSTEM_INSTRUCTION },
          { role: 'user', content: [
            { type: 'text', text: KOSEKI_TASK_PROMPT },
            ...input.parts.map((part, index) => part.mimeType === 'application/pdf'
              ? { type: 'file', file: { filename: `sample-${index + 1}.pdf`, file_data: `data:application/pdf;base64,${part.base64Data}` } }
              : { type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.base64Data}` } }),
          ] },
        ],
      }),
    })
    // エラー本文は入力を含む場合があるため読まず、状態だけを分類する。
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const result = await response.json()
    const choice = result.choices?.[0]
    if (choice?.finish_reason !== 'stop') {
      throw new Error(choice?.finish_reason === 'length' ? 'MAX_TOKENS' : 'NOT_STOPPED')
    }
    const parsed = kosekiResultSchema.safeParse(JSON.parse(choice.message?.content ?? ''))
    if (!parsed.success) throw new Error('INVALID_SCHEMA')
    const usage = result.usage
    return {
      success: true,
      data: sanitizeFamilyTreeData(parsed.data),
      provider: 'openrouter',
      model,
      usage: {
        inputTokens: usage?.prompt_tokens ?? null,
        outputTokens: usage?.completion_tokens ?? null,
        cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
        thinkingTokens: usage?.completion_tokens_details?.reasoning_tokens ?? null,
      },
    }
  } catch (error) {
    return { success: false, error: `見本の解析に失敗しました: ${analysisErrorCategory(error)}` }
  }
}
