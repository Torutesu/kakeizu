import '../server-guard'
import { createHash } from 'node:crypto'
import { draftFactsSchema, factsToDraft, DRAFT_SYSTEM, DRAFT_TASK } from './draftFacts'
import { zodResponseFormat } from 'openai/helpers/zod'
import { KOSEKI_SYSTEM_INSTRUCTION, KOSEKI_TASK_PROMPT } from '../koseki-prompt'
import { kosekiResultSchema } from './schema'
import { isBundledSample } from './sampleOnly'
import { sanitizeFamilyTreeData } from './sanitize'
import { analysisErrorCategory } from './errorCategory'
import { segmentInput, type AnalysisSegment } from './segments'
import { AnalysisInput, AnalysisOutcome } from './types'

export const OPENROUTER_SAMPLE_MODELS = [
  'google/gemini-4-carbon',
  'google/gemini-3.1-pro-preview',
  'google/gemini-3-flash-preview',
] as const

/** 見本での比較だけを許可する。通常の戸籍や他社への代替送信には使わない。 */
export async function runOpenRouterSample(input: AnalysisInput, segment?: AnalysisSegment, factsMode = false): Promise<AnalysisOutcome> {
  if (process.env.AI_SAMPLE_ONLY !== 'true' || !isBundledSample(input)) {
    return { success: false, error: 'OpenRouterでの確認は同梱の見本だけに限定しています。' }
  }
  const model = process.env.OPENROUTER_SAMPLE_MODEL ?? ''
  if (!OPENROUTER_SAMPLE_MODELS.some(allowed => allowed === model)) {
    return { success: false, error: '見本確認用のモデル設定が無効です。' }
  }
  return requestOpenRouter(input, model, '見本', segment, factsMode)
}

/** 実データは開発環境でも確認済みの固定経路以外へ送らない。 */
export async function runOpenRouterProduction(input: AnalysisInput, segment?: AnalysisSegment, factsMode = false): Promise<AnalysisOutcome> {
  if (process.env.AI_SAMPLE_ONLY !== 'false' ||
      process.env.AI_NO_TRAINING_CONFIRMED !== 'true' ||
      process.env.OPENROUTER_SAFETY_RETENTION_ACCEPTED !== 'true') {
    return { success: false, error: '学習不使用と安全監視目的の保持条件が未確認のため解析を停止しました。' }
  }
  if (process.env.OPENROUTER_PRODUCTION_MODEL !== 'google/gemini-4-carbon') {
    return { success: false, error: '確認済みの本番モデルが設定されていないため解析を停止しました。' }
  }
  return requestOpenRouter(input, process.env.OPENROUTER_PRODUCTION_MODEL, '戸籍', segment, factsMode)
}

// 必ず見本/本番のゲートを経由し、直接呼ぶ送信関数は公開しない。
async function requestOpenRouter(input: AnalysisInput, model: string, label: string, segment?: AnalysisSegment, factsMode = false): Promise<AnalysisOutcome> {
  const apiKey = process.env.OPENROUTER_API_KEY
  if (!apiKey) return { success: false, error: '解析用のAPIキーが設定されていません。' }
  const scopeHash = createHash('sha256')
  for (const part of input.parts) scopeHash.update(part.base64Data)
  scopeHash.update(JSON.stringify(segment ?? null))
  const scope = scopeHash.digest('hex')
  const signal = AbortSignal.timeout(260_000)
  try {
    if (segment) input = await segmentInput(input, segment)
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal,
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
        response_format: factsMode ? zodResponseFormat(draftFactsSchema, 'koseki_facts') : zodResponseFormat(kosekiResultSchema, 'koseki_result'),
        messages: [
          { role: 'system', content: factsMode ? DRAFT_SYSTEM : KOSEKI_SYSTEM_INSTRUCTION },
          { role: 'user', content: [
            { type: 'text', text: (factsMode ? DRAFT_TASK : KOSEKI_TASK_PROMPT) + (segment && segment.tile >= 0 ? '\n今回はページの一部分を読み取ります。1枚目は全体の位置・続柄を理解する補助、2枚目が抽出対象の拡大領域です。2枚目に記載された人物とその関係だけを抽出してください。領域の外の内容や欠けた文字を推測で補わず、判読不能として残してください。' : '') },
            ...input.parts.map((part, index) => part.mimeType === 'application/pdf'
              ? { type: 'file', file: { filename: `document-${index + 1}.pdf`, file_data: `data:application/pdf;base64,${part.base64Data}` } }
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
    const raw = JSON.parse(choice.message?.content ?? '')
    const parsed = factsMode ? draftFactsSchema.safeParse(raw) : kosekiResultSchema.safeParse(raw)
    if (!parsed.success) throw new Error('INVALID_SCHEMA')
    const data = factsMode ? factsToDraft(draftFactsSchema.parse(raw), scope) : sanitizeFamilyTreeData(kosekiResultSchema.parse(raw))
    const usage = result.usage
    return {
      success: true,
      data,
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
    return { success: false, error: `${label}の解析に失敗しました: ${analysisErrorCategory(error)}` }
  }
}
