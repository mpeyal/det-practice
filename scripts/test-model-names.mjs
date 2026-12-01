// Model display names: Claude aliases resolve to exact versions from replies,
// future versions and dated ids parse correctly, ChatGPT slugs get tidy names.
// Run: node scripts/test-model-names.mjs   (no network, no CLI calls)
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../server/server.mjs', import.meta.url), 'utf8')
const load = name => new Function(src.match(new RegExp(`function ${name}[\\s\\S]*?\\n}\\n`))[0] + `; return ${name}`)()
const pretty = load('prettyClaudeModel'), resolved = load('resolvedClaudeModel'), openai = load('prettyOpenAiModel')
const cases = [
  [pretty('opus'), 'Claude Opus (newest)'], [pretty('claude-opus-5-5'), 'Claude Opus 5.5'],
  [pretty('claude-opus-6'), 'Claude Opus 6'], [pretty('claude-opus-5-6'), 'Claude Opus 5.6'],
  [pretty('claude-opus-6-20270101'), 'Claude Opus 6'], [pretty('claude-haiku-4-5-20251001'), 'Claude Haiku 4.5'],
  [pretty(''), 'Claude (default model)'],
  [resolved({ 'claude-haiku-5-5': { outputTokens: 3 }, 'claude-opus-5-5': { outputTokens: 200 } }, 'opus'), 'claude-opus-5-5'],
  [resolved({ 'claude-haiku-5-5': { outputTokens: 3 }, 'claude-opus-5-5': { outputTokens: 200 } }, ''), 'claude-opus-5-5'],
  [resolved({ 'claude-opus-6': {} }, 'opus'), 'claude-opus-6'], [resolved({}, 'opus'), ''],
  [openai('gpt-6-astra'), 'GPT-6-Astra'], [openai('gpt-5.6-terra'), 'GPT-5.6-Terra'],
]
const bad = cases.filter(([got, want]) => got !== want)
if (bad.length) { console.error('FAIL', bad); process.exit(1) }
console.log(`PASS model names: ${cases.length} cases`)
