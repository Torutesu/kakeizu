import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const names = ['active-system', 'active-task', 'active-compact', 'candidate-system']

// 解説や未採用案を誤って本番へ送らないよう、名前付きブロックだけを取り出す。
export function compileReadingRules(markdown) {
  const blocks = new Map()
  for (const match of markdown.matchAll(/^```reading:([^\n]+)\n([\s\S]*?)\n```$/gm)) {
    const [, name, text] = match
    if (!names.includes(name) || blocks.has(name) || !text.trim()) throw Error('読取規則のブロック名・重複・空欄を確認してください')
    blocks.set(name, text)
  }
  if (blocks.size !== names.length) throw Error('読取規則の必須ブロックが不足しています')
  if (blocks.get('candidate-system').length > blocks.get('active-system').length) throw Error('候補指示が現行より長くなっています')
  return {
    active: { system: blocks.get('active-system'), task: blocks.get('active-task'), compact: '\n' + blocks.get('active-compact') },
    candidate: { system: blocks.get('candidate-system') },
  }
}

export function generatedReadingRules(markdown) {
  return JSON.stringify(compileReadingRules(markdown), null, 2) + '\n'
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = generatedReadingRules(readFileSync(resolve(root, 'docs/KOSEKI_READING_RULES.md'), 'utf8'))
  const target = resolve(root, 'lib/analysis/readingRules.generated.json')
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== output) throw Error('読取規則を変更したら pnpm reading:generate を実行してください')
    console.log('読取規則と生成物が一致しています')
  } else {
    writeFileSync(target, output)
    console.log('読取規則を生成しました。候補は本番に採用されません')
  }
}
