// The Claude/ChatGPT provider choice survives an app restart (saved in the
// app's data folder); per-app API keys/tokens are never written to disk.
// Run: node scripts/test-account-prefs.mjs   (no AI requests)
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'parrot-prefs-'))
const server = new URL('../server/server.mjs', import.meta.url).href
const launch = body => execFileSync(process.execPath, ['--input-type=module', '-e', `
  const { startServer } = await import(${JSON.stringify(server)}); const { server, port } = await startServer({ port: 0 })
  const B = 'http://localhost:' + port, post = (a, b) => fetch(B + '/api/account/' + a, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const status = async () => (await (await fetch(B + '/api/status?noverify=1')).json()).provider
  ${body}
  server.close(); process.exit(0)`], { env: { ...process.env, PARROT_DATA_DIR: dir }, encoding: 'utf8' }).split('\n').filter(l => l.startsWith('RESULT')).join('\n')
const first = launch(`console.log('RESULT', await status()); await post('provider', { provider: 'claude' }); await post('override', { kind: 'api_key', value: 'sk-never-on-disk' })`)
const second = launch(`console.log('RESULT', await status()); const m = (await (await fetch(B + '/api/status?noverify=1&model_openai=gpt-5.6-terra&model_claude=opus')).json()).model; console.log('RESULT model', m); await post('provider', { provider: 'openai' })`)
const third = launch(`console.log('RESULT', await status()); console.log('RESULT model', (await (await fetch(B + '/api/status?noverify=1&model_openai=gpt-5.6-terra&model_claude=opus')).json()).model)`)
const onDisk = readdirSync(dir).map(f => readFileSync(join(dir, f), 'utf8')).join('\n')
const ok = first === 'RESULT openai' && second === 'RESULT claude\nRESULT model opus' && third === 'RESULT openai\nRESULT model gpt-5.6-terra' && !onDisk.includes('sk-never-on-disk')
if (!ok) { console.error('FAIL', { first, second, third, onDisk }); process.exit(1) }
console.log('PASS account prefs: provider remembered across restarts (openai → claude → openai), each provider gets its own saved model, secrets not written to disk')
