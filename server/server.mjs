// Optional local backend for AI grading with a ChatGPT subscription.
//
// The offline app itself never needs a server. This tiny Node server adds one
// capability: it shells out to the Codex CLI (`codex exec`), which is already
// logged in with the user's ChatGPT subscription, so writing and speaking get
// graded automatically — no API key, no copy/paste.
//
// (Same approach as the NeuroVAT studio backend: a local process invokes the
// claude CLI, inheriting its subscription OAuth login.)
//
// Run:  npm run serve      → builds dist/ and serves it + /api on :8000
//       node server/server.mjs   → serve an existing dist/ + /api
//
// Endpoints:
//   GET  /api/health  → { ok, backend: 'openai-cli'|'none', cli }
//   POST /api/grade   → { ok, text }  (body: { prompt })

import { createServer } from 'node:http'
import { spawn, execSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, extname, normalize, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import os from 'node:os'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')
const PORT = Number(process.env.PORT) || 8000

// extra directories a CLI is commonly installed in but that a macOS/Linux GUI
// app (launched from Dock/Finder) does NOT get on its PATH.
const EXTRA_BIN_DIRS = (() => {
  const home = os.homedir()
  if (process.platform === 'win32') return []
  return [
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
    join(home, '.claude', 'local'), join(home, '.claude', 'bin'),
    join(home, '.local', 'bin'), join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'), join(home, '.deno', 'bin'),
    '/opt/homebrew/lib/node_modules/.bin', '/usr/local/lib/node_modules/.bin',
  ]
})()

// ---- locate the Claude Code CLI (standard installs, VS Code ext, PATH) ----
function findClaudeCli() {
  const home = os.homedir()
  const isWin = process.platform === 'win32'
  const exe = isWin ? 'claude.exe' : 'claude'
  // 1) known install locations
  const direct = [
    join(home, '.claude', 'local', exe),
    join(home, '.claude', 'bin', exe),
    join(home, '.local', 'bin', exe),
    join(home, '.npm-global', 'bin', exe),
    ...(isWin ? [] : EXTRA_BIN_DIRS.map(d => join(d, 'claude'))),
  ]
  for (const p of direct) if (existsSync(p)) return p
  // 2) nvm-managed node installs (~/.nvm/versions/node/<v>/bin/claude)
  if (!isWin) {
    const nvmBase = join(home, '.nvm', 'versions', 'node')
    try {
      if (existsSync(nvmBase)) for (const v of readdirSync(nvmBase)) {
        const p = join(nvmBase, v, 'bin', 'claude')
        if (existsSync(p)) return p
      }
    } catch { /* ignore */ }
  }
  // 3) VS Code / Cursor extension bundled binary (newest version wins)
  for (const ext of ['.vscode', '.vscode-insiders', '.cursor']) {
    const base = join(home, ext, 'extensions')
    if (!existsSync(base)) continue
    let dirs = []
    try { dirs = readdirSync(base).filter(d => d.startsWith('anthropic.claude-code-')).sort() } catch {}
    for (const d of dirs.reverse()) {
      const p = join(base, d, 'resources', 'native-binary', exe)
      if (existsSync(p)) return p
    }
  }
  // 4) macOS/Linux: ask the user's shells where claude is. GUI apps get a
  //    minimal PATH, so this is what finds nvm/Homebrew/npm installs. Try
  //    several shells (login + interactive so .zprofile AND .zshrc are read),
  //    and take the last absolute path the shell prints.
  if (!isWin) {
    const shells = [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(Boolean)
    for (const sh of [...new Set(shells)]) {
      try {
        const raw = execSync(`'${sh}' -ilc 'command -v claude || which claude' 2>/dev/null`, { encoding: 'utf8', timeout: 6000, shell: '/bin/sh' })
        const line = raw.split('\n').map(s => s.trim()).filter(Boolean).reverse().find(s => s.startsWith('/') && existsSync(s))
        if (line) return line
      } catch { /* try next shell */ }
    }
  }
  // 5) last resort: bare name on PATH
  return 'claude'
}

function findCodexCli() {
  const home = os.homedir()
  const isWin = process.platform === 'win32'
  const exe = isWin ? 'codex.exe' : 'codex'
  // The standalone Codex installer places its user-facing command in
  // ~/.local/bin on macOS/Linux. A desktop app launched by Finder has a
  // minimal PATH, so checking only PATH (or the old ~/.codex/bin location)
  // makes a correctly installed CLI look missing.
  const direct = [
    join(home, '.local', 'bin', exe),
    join(home, '.codex', 'bin', exe), // legacy location
    ...(isWin ? [] : EXTRA_BIN_DIRS.map(d => join(d, 'codex'))),
  ]
  for (const p of direct) if (existsSync(p)) return p
  if (!isWin) {
    const shells = [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(Boolean)
    for (const sh of [...new Set(shells)]) {
      try {
        const raw = execSync(`'${sh}' -ilc 'command -v codex || which codex' 2>/dev/null`, { encoding: 'utf8', timeout: 6000, shell: '/bin/sh' })
        const line = raw.split('\n').map(s => s.trim()).filter(Boolean).reverse().find(s => s.startsWith('/') && existsSync(s))
        if (line) return line
      } catch { /* try next shell */ }
    }
  }
  return which('codex') ? 'codex' : null
}

// Detected lazily and re-runnable — the user may install / log in to the CLI
// after the app has already started, so the AI Account "Refresh" re-detects.
let CLAUDE = findClaudeCli()
let CLI_FOUND = CLAUDE !== 'claude' || which('claude')
function redetectClaude() {
  // a manually-entered path (from `which claude`) always wins
  if (account.claudePath && existsSync(account.claudePath)) {
    CLAUDE = account.claudePath; CLI_FOUND = true
    return { cli: CLAUDE, found: true }
  }
  CLAUDE = findClaudeCli()
  CLI_FOUND = CLAUDE !== 'claude' || which('claude')
  return { cli: CLAUDE, found: CLI_FOUND }
}
let CODEX = findCodexCli()
function redetectCodex() {
  CODEX = findCodexCli()
  return { cli: CODEX, found: !!CODEX }
}

// ---- per-app account state ----
// The provider choice (and a manual Claude CLI path) is remembered between
// launches in the desktop app's data folder. Secrets — per-app API keys and
// tokens — are never written to disk; they live only in this process.
// Mirrors the NeuroVAT "Claude account" dialog: switch provider, override the
// login for THIS app only, without touching the global Claude Code login.
const account = {
  provider: 'openai',      // ParrotReady uses the existing ChatGPT/Codex login.
  overrideKind: null,      // 'api_key' | 'oauth' | null
  overrideValue: null,
  openaiKey: null,
  claudePath: null,        // manual CLI path (from `which claude`) — always wins
}
const ACCOUNT_FILE = process.env.PARROT_DATA_DIR ? join(process.env.PARROT_DATA_DIR, 'account-prefs.json') : null
try {
  const saved = ACCOUNT_FILE ? JSON.parse(readFileSync(ACCOUNT_FILE, 'utf8')) : {}
  if (['claude', 'openai'].includes(saved.provider)) account.provider = saved.provider
  if (typeof saved.claudePath === 'string' && existsSync(saved.claudePath)) account.claudePath = saved.claudePath
} catch { /* first launch: keep defaults */ }
function saveAccountPrefs() {
  if (!ACCOUNT_FILE) return
  try { writeFileSync(ACCOUNT_FILE, JSON.stringify({ provider: account.provider, claudePath: account.claudePath })) } catch { /* read-only */ }
}

// environment for a spawned CLI, applying the per-app override
function cliEnv() {
  const env = { ...process.env }
  // ensure common install dirs are on PATH (GUI apps on macOS start minimal)
  if (EXTRA_BIN_DIRS.length) {
    const sep = ':'
    const have = new Set((env.PATH || '').split(sep))
    const add = EXTRA_BIN_DIRS.filter(d => !have.has(d))
    if (add.length) env.PATH = [env.PATH, ...add].filter(Boolean).join(sep)
  }
  if (account.overrideValue) {
    if (account.overrideKind === 'api_key') {
      env.ANTHROPIC_API_KEY = account.overrideValue
      delete env.CLAUDE_CODE_OAUTH_TOKEN
    } else {
      env.CLAUDE_CODE_OAUTH_TOKEN = account.overrideValue
      delete env.ANTHROPIC_API_KEY
    }
  }
  if (account.openaiKey) env.OPENAI_API_KEY = account.openaiKey
  return env
}

// run a short claude subcommand (auth status/login/logout), return {ok, out}
function runClaudeCmd(args, { detached = false, timeout = 30000 } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(CLAUDE, args, {
        cwd: ROOT,
        shell: process.platform === 'win32',
        windowsHide: !detached,
        detached,
        stdio: detached ? 'ignore' : 'pipe',
        env: cliEnv(),
      })
    } catch (e) { resolve({ ok: false, out: e.message }); return }
    if (detached) { try { child.unref() } catch {} ; resolve({ ok: true, out: 'launched' }); return }
    let out = '', err = ''
    const timer = setTimeout(() => { try { child.kill() } catch {} ; resolve({ ok: false, out: 'timed out' }) }, timeout)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, out: e.message }) })
    child.on('close', code => { clearTimeout(timer); resolve({ ok: code === 0, out: out || err }) })
  })
}

function runCodexCmd(args, { detached = false, timeout = 30000 } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(CODEX, args, {
        cwd: ROOT,
        shell: process.platform === 'win32',
        windowsHide: !detached,
        detached,
        stdio: detached ? 'ignore' : 'pipe',
        env: cliEnv(),
      })
    } catch (e) { resolve({ ok: false, out: e.message }); return }
    if (detached) { try { child.unref() } catch {} ; resolve({ ok: true, out: 'launched' }); return }
    let out = '', err = ''
    const timer = setTimeout(() => { try { child.kill() } catch {} ; resolve({ ok: false, out: 'timed out' }) }, timeout)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, out: e.message }) })
    child.on('close', code => { clearTimeout(timer); resolve({ ok: code === 0, out: out || err }) })
  })
}

async function accountStatus() {
  let codexModels = []
  try {
    const cache = JSON.parse(await readFile(join(process.env.CODEX_HOME || join(os.homedir(), '.codex'), 'models_cache.json'), 'utf8'))
    codexModels = (cache.models || []).filter(m => m.visibility === 'list').map(m => ({ id: m.slug, label: m.display_name || m.slug }))
  } catch { /* Automatic remains available before Codex has cached its catalog. */ }
  const providers = {
    claude: { available: !!CLI_FOUND, cli: CLI_FOUND ? CLAUDE : null },
    openai: { available: !!CODEX, cli: CODEX },
  }
  const st = { provider: account.provider, providers, override: null, account: null, openaiAccount: null, claudePath: account.claudePath, cliResolved: CLI_FOUND ? CLAUDE : null }
  if (account.overrideValue) {
    st.override = { kind: account.overrideKind, tail: account.overrideValue.slice(-4) }
  }
  if (account.provider === 'claude' && CLI_FOUND) {
    const r = await runClaudeCmd(['auth', 'status'])
    if (r.ok) {
      try {
        const m = r.out.match(/\{[\s\S]*\}/)
        if (m) st.account = JSON.parse(m[0])
      } catch {}
    }
  }
  if (CODEX) {
    const r = await runCodexCmd(['login', 'status'])
    st.openaiAccount = { loggedIn: r.ok, status: r.out.trim() }
  }
  st.models = { openai: codexModels, claude: ['opus', 'sonnet', 'haiku'].map(id => ({ id, label: claudeLabel(id) })) }
  return st
}

// ---- does the selected model actually answer? ----
// Being signed in is not enough: a ChatGPT/Claude plan may not include the
// configured model (e.g. Codex rejects models outside the account's catalog).
// Every real grading result and an occasional one-word probe record per model
// whether it works, so the status pill only says "online" when it really is.
// Checks are rare on purpose: a Codex request carries ~19k tokens of agent
// instructions, so each probe uses real subscription allowance. Results are
// kept for a day (saved to disk when the desktop app gives us a data folder),
// and real grading results refresh them for free.
const modelHealth = new Map() // `${provider}:${model}` → { ok, at, error, access, rate }
const MODEL_HEALTH_TTL_MS = 24 * 60 * 60 * 1000
const RATE_LIMIT_TTL_MS = 5 * 60 * 1000 // "too many requests" is temporary
const probesInFlight = new Map()
const HEALTH_FILE = process.env.PARROT_DATA_DIR ? join(process.env.PARROT_DATA_DIR, 'model-health.json') : null
try { if (HEALTH_FILE) for (const [k, v] of Object.entries(JSON.parse(readFileSync(HEALTH_FILE, 'utf8')))) modelHealth.set(k, v) } catch { /* first run */ }
function saveHealth() {
  if (!HEALTH_FILE) return
  try { writeFileSync(HEALTH_FILE, JSON.stringify(Object.fromEntries([...modelHealth].map(([k, v]) => [k, { ...v, raw: undefined }])))) } catch { /* read-only */ }
}
const RATE_ERROR = /\b429\b|too many requests|rate.?limit|usage limit|quota exceeded|try again later/i
const healthFresh = h => h && Date.now() - h.at < (h.rate ? RATE_LIMIT_TTL_MS : MODEL_HEALTH_TTL_MS)
const ACCESS_ERROR = /not supported when using|model_not_found|not_in_accessible_catalog|does not have access|not available on your|invalid model|unknown model|model .* (?:not found|does not exist)/i

/** Pull the meaningful line out of CLI output (Codex prints a long header first). */
function cliErrorSummary(error) {
  const text = String(error || '')
  const msg = text.match(/"message"\s*:\s*"([^"]+)"/)?.[1] || text.match(/^ERROR:?\s*(.+)$/m)?.[1] || text.trim().split('\n').filter(Boolean).at(-1) || ''
  return msg.slice(0, 300)
}

function noteModelResult(provider, model, ok, error = '', resolved = '') {
  const text = String(error)
  const prev = modelHealth.get(`${provider}:${model || ''}`)
  modelHealth.set(`${provider}:${model || ''}`, { ok, at: Date.now(), resolved: resolved || prev?.resolved || '', error: ok ? '' : cliErrorSummary(error), raw: ok ? '' : text.slice(-1500), access: !ok && ACCESS_ERROR.test(text), rate: !ok && !ACCESS_ERROR.test(text) && RATE_ERROR.test(text) })
  saveHealth()
}

function probeModel(provider, model) {
  const key = `${provider}:${model || ''}`
  if (probesInFlight.has(key)) return probesInFlight.get(key)
  const p = runClaude('Reply with exactly the word OK and nothing else.', model)
    .then(r => { noteModelResult(provider, model, r.ok, r.error, r.resolvedModel); return modelHealth.get(key) })
    .finally(() => probesInFlight.delete(key))
  probesInFlight.set(key, p)
  return p
}

/** Plain-language version of a CLI failure for the person practising. */
function friendlyGradeError(provider, model, error) {
  const plan = provider === 'openai' ? 'ChatGPT' : 'Claude'
  if (ACCESS_ERROR.test(String(error))) return `${model || 'The default model'} isn't available on your ${plan} plan. Choose another model in Settings → AI Account.`
  if (RATE_ERROR.test(String(error))) return `${plan} is limiting requests right now (too many requests). Wait a few minutes, then press Retry.`
  return cliErrorSummary(error) || error
}

// ---- compact AI status for the always-visible status pill ----
// Which provider marks answers, its default model (with a readable name) and
// whether it is signed in. Cached briefly: each check spawns the provider CLI.
let statusCache = null
const STATUS_TTL_MS = 30000

/**
 * Aliases (opus/sonnet/haiku) always mean "newest of that family" in the Claude
 * CLI, so they keep working when new versions ship. The reply's modelUsage
 * names the exact model that answered, e.g. claude-opus-5-5 → "Claude Opus 5.5".
 */
function resolvedClaudeModel(usage, requested) {
  const ids = Object.keys(usage || {})
  if (!ids.length) return ''
  const family = /^(opus|sonnet|haiku)$/i.test(requested || '') ? requested.toLowerCase() : null
  if (family) return ids.find(id => id.includes(family)) || ''
  if (requested && ids.includes(requested)) return requested
  // default model: the one that produced the most output (small helpers may also appear)
  return ids.sort((a, b) => (usage[b]?.outputTokens || 0) - (usage[a]?.outputTokens || 0))[0]
}

function prettyOpenAiModel(id) {
  return String(id).split('-').map(w => /^gpt$/i.test(w) ? 'GPT' : w.charAt(0).toUpperCase() + w.slice(1)).join('-')
}

function prettyClaudeModel(id) {
  if (!id) return 'Claude (default model)'
  const alias = { opus: 'Claude Opus (newest)', sonnet: 'Claude Sonnet (newest)', haiku: 'Claude Haiku (newest)' }[id]
  if (alias) return alias
  const m = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?=$|-))?/i.exec(id) // a trailing -YYYYMMDD date is not a version
  if (m) return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
  return id
}

async function signInStatus() {
  if (statusCache && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value
  redetectClaude()
  redetectCodex()
  const provider = account.provider
  let online = false, reason = '', defaultModel = null, models = []
  if (provider === 'openai') {
    const home = process.env.CODEX_HOME || join(os.homedir(), '.codex')
    try {
      const cache = JSON.parse(await readFile(join(home, 'models_cache.json'), 'utf8'))
      models = (cache.models || []).filter(m => m.visibility === 'list').map(m => ({ id: m.slug, label: m.display_name || m.slug }))
    } catch { /* catalog not cached yet */ }
    try {
      const id = /^\s*model\s*=\s*"([^"]+)"/m.exec(await readFile(join(home, 'config.toml'), 'utf8'))?.[1]
      if (id) defaultModel = { id, label: models.find(m => m.id === id)?.label || prettyOpenAiModel(id) }
    } catch { /* no config: Codex picks its own default */ }
    if (!defaultModel) defaultModel = { id: '', label: 'ChatGPT (default model)' }
    if (!CODEX) reason = 'ChatGPT’s codex CLI is not installed'
    else {
      const r = await runCodexCmd(['login', 'status'], { timeout: 10000 })
      online = r.ok
      if (!online) reason = 'Not signed in to ChatGPT'
    }
  } else {
    models = ['opus', 'sonnet', 'haiku'].map(id => ({ id, label: prettyClaudeModel(id) }))
    let id = ''
    try { id = JSON.parse(await readFile(join(os.homedir(), '.claude', 'settings.json'), 'utf8')).model || '' } catch { /* none set */ }
    defaultModel = { id, label: prettyClaudeModel(id) }
    if (!CLI_FOUND) reason = 'Claude Code CLI is not installed'
    else if (account.overrideValue) online = true // per-app API key / token supplied
    else {
      const r = await runClaudeCmd(['auth', 'status'], { timeout: 10000 })
      try { online = !!JSON.parse(r.out.match(/\{[\s\S]*\}/)?.[0] || '{}').loggedIn } catch { online = false }
      if (!online) reason = 'Not signed in to Claude'
    }
  }
  const value = { provider, providerLabel: provider === 'openai' ? 'ChatGPT' : 'Claude', signedIn: online, reason, defaultModel, models }
  statusCache = { at: Date.now(), value }
  return value
}

/**
 * Status for the pill. `model` is the user's chosen grading model ('' = the
 * provider default). Online only when signed in AND that model answered.
 */
/** Best name for a Claude choice: exact version once a reply has told us. */
function claudeLabel(id) {
  const resolved = modelHealth.get(`claude:${id || ''}`)?.resolved
  return resolved ? prettyClaudeModel(resolved) : prettyClaudeModel(id)
}

async function aiStatus(model = '', { verify = true } = {}) {
  const base = await signInStatus()
  if (base.provider === 'claude') {
    base.models = base.models.map(m => ({ ...m, label: claudeLabel(m.id) }))
    base.defaultModel = { ...base.defaultModel, label: claudeLabel(base.defaultModel?.id) }
  }
  const effective = model || base.defaultModel?.id || ''
  const label = (model ? base.models.find(m => m.id === model)?.label || (base.provider === 'openai' ? prettyOpenAiModel(model) : model) : base.defaultModel?.label) || base.defaultModel?.label
  const availability = {}
  for (const [key, h] of modelHealth) {
    const [prov, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
    if (prov === base.provider && id && healthFresh(h)) availability[id] = h.ok ? 'ok' : h.access ? 'not-on-plan' : h.rate ? 'busy' : 'error'
  }
  let online = base.signedIn, reason = base.reason, checking = false
  if (base.signedIn) {
    const key = `${base.provider}:${effective}`
    let h = modelHealth.get(key)
    // Free check first: Codex keeps the account's own model catalog. A model
    // missing from it is not on this plan — no need to spend a test request.
    if (base.provider === 'openai' && effective && base.models.length && !base.models.some(m => m.id === effective)) {
      h = { ok: false, access: true, rate: false, at: Date.now(), error: 'not in your ChatGPT model list' }
    }
    if (!healthFresh(h) && verify) h = await probeModel(base.provider, effective)
    else if (!healthFresh(h)) h = null
    if (!h) { checking = true; online = false; reason = 'Checking the model…' }
    else if (!h.ok) {
      online = false
      reason = h.access
        ? `${label} isn't available on your ${base.providerLabel} plan — choose another model in Settings`
        : h.rate ? `${base.providerLabel} is limiting requests right now (too many requests) — try again in a few minutes`
        : `${label} did not respond: ${h.error.replace(/\s+/g, ' ').slice(0, 140)}`
    }
    if (h) availability[effective || ''] = h.ok ? 'ok' : h.access ? 'not-on-plan' : h.rate ? 'busy' : 'error'
  }
  const finalLabel = base.provider === 'claude' ? claudeLabel(effective) : label
  const busy = !!(base.signedIn && modelHealth.get(`${base.provider}:${effective}`)?.rate && healthFresh(modelHealth.get(`${base.provider}:${effective}`)))
  const labels = Object.fromEntries(base.models.map(m => [m.id, m.label]))
  return { ...base, model: effective, modelLabel: finalLabel, online, checking, busy, reason: reason.replace(label, finalLabel), availability, labels }
}

function which(cmd) {
  const isWin = process.platform === 'win32'
  const paths = (process.env.PATH || '').split(isWin ? ';' : ':')
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const p of paths) for (const e of exts) if (p && existsSync(join(p, cmd + e))) return true
  return false
}

function spawnGrader(prompt, model) {
  if (model && !/^[a-z0-9._-]+$/i.test(model)) return { error: 'Invalid grading model' }
  // OpenAI (ChatGPT subscription) path via the codex CLI
  if (account.provider === 'openai') {
    if (!CODEX) return { error: 'ChatGPT/codex CLI not installed — run `npm i -g @openai/codex` and `codex login`, or switch provider to Claude' }
    const args = ['exec', '--sandbox', 'read-only', '--skip-git-repo-check']
    if (model) args.push('-m', model)
    args.push('-')
    return { cli: CODEX, args, kind: 'codex' }
  }
  // Claude path
  if (!CLI_FOUND) return { error: 'claude CLI not found — install Claude Code and log in' }
  const args = ['-p', '--output-format', 'json']
  if (model) args.push('--model', model)
  return { cli: CLAUDE, args, kind: 'claude' }
}

function runClaude(prompt, model) {
  return new Promise((resolve) => {
    const spec = spawnGrader(prompt, model)
    if (spec.error) { resolve({ ok: false, error: spec.error }); return }
    let child
    try {
      child = spawn(spec.cli, spec.args, {
        cwd: ROOT,
        shell: process.platform === 'win32', // resolve a .cmd shim if needed
        windowsHide: true,
        env: cliEnv(),
      })
    } catch (e) {
      resolve({ ok: false, error: `could not launch ${spec.kind} CLI: ${e.message}` })
      return
    }
    let out = '', err = ''
    const timer = setTimeout(() => { try { child.kill() } catch {} ; resolve({ ok: false, error: 'grading timed out (120s)' }) }, 120000)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', e => { clearTimeout(timer); resolve({ ok: false, error: `${spec.kind} CLI error: ${e.message}` }) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0) { resolve({ ok: false, error: (err || out || `CLI exited with code ${code}`).slice(-1000) }); return }
      if (spec.kind === 'codex') {
        // codex exec prints the plain assistant reply on stdout
        if (!out.trim()) { resolve({ ok: false, error: (err || 'no output from codex').slice(-500) }); return }
        resolve({ ok: true, text: out })
        return
      }
      // claude --output-format json prints a result envelope on stdout
      const m = out.match(/\{[\s\S]*\}\s*$/)
      if (!m) { resolve({ ok: false, error: (err || out || 'no output from claude CLI').slice(-500) }); return }
      try {
        const data = JSON.parse(m[0])
        if (data.is_error) { resolve({ ok: false, error: data.result || 'CLI reported an error' }); return }
        resolve({ ok: true, text: data.result || '', resolvedModel: resolvedClaudeModel(data.modelUsage, model) })
      } catch {
        resolve({ ok: false, error: 'could not parse claude CLI output' })
      }
    })
    child.stdin.write(prompt)
    child.stdin.end()
  })
}

// ---- static file serving (serves the built dist/) ----
const MIME = {
  '.pdf': 'application/pdf',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain', '.md': 'text/markdown',
}

async function serveStatic(req, res, distDir) {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (path === '/') path = '/index.html'
  const full = normalize(join(distDir, path))
  if (!full.startsWith(distDir)) { res.writeHead(403).end('forbidden'); return }
  try {
    const body = await readFile(full)
    res.writeHead(200, { 'content-type': MIME[extname(full)] || 'application/octet-stream' })
    res.end(body)
  } catch {
    // SPA fallback
    try {
      const body = await readFile(join(distDir, 'index.html'))
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found (run `npm run build` first)')
    }
  }
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(JSON.stringify(obj))
}

function makeHandler(distDir) {
  return async (req, res) => {
  const url = new URL(req.url, 'http://x')

  if (req.method === 'OPTIONS' && url.pathname.startsWith('/api')) {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type',
    })
    res.end(); return
  }

  if (url.pathname === '/api/health') {
    const anyBackend = (account.provider === 'claude' && CLI_FOUND) || (account.provider === 'openai' && CODEX)
    const cli = account.provider === 'openai' ? CODEX : (CLI_FOUND ? CLAUDE : null)
    sendJson(res, 200, { ok: true, backend: anyBackend ? `${account.provider}-cli` : 'none', provider: account.provider, cli })
    return
  }

  if (url.pathname === '/api/status') {
    if (url.searchParams.has('refresh')) statusCache = null
    // The client sends its saved choice for each provider; pick the one for the
    // provider that is active right now, so a just-switched provider never gets
    // the other provider's model.
    const model = url.searchParams.get(`model_${account.provider}`) ?? url.searchParams.get('model') ?? ''
    if (model && !/^[a-z0-9._-]+$/i.test(model)) { sendJson(res, 400, { ok: false, error: 'invalid model' }); return }
    if (url.searchParams.has('recheck')) modelHealth.delete(`${account.provider}:${model || (await signInStatus()).defaultModel?.id || ''}`)
    sendJson(res, 200, { ok: true, ...(await aiStatus(model, { verify: !url.searchParams.has('noverify') })) })
    return
  }

  // --- account management (mirrors the NeuroVAT "Claude account" dialog) ---
  if (url.pathname === '/api/account' && req.method === 'GET') {
    redetectClaude() // re-scan for the CLI (user may have just installed/logged in)
    redetectCodex()
    sendJson(res, 200, { ok: true, ...(await accountStatus()) })
    return
  }

  if (url.pathname.startsWith('/api/account/') && req.method === 'POST') {
    let raw = ''
    req.on('data', c => { raw += c; if (raw.length > 100_000) req.destroy() })
    req.on('end', async () => {
      let body = {}
      try { body = raw ? JSON.parse(raw) : {} } catch {}
      const action = url.pathname.split('/').pop()
      statusCache = null // provider, login or key may change: recheck the status pill

      if (action === 'login') {
        if (!CLI_FOUND) { sendJson(res, 503, { ok: false, error: 'claude CLI not found' }); return }
        // launch interactive browser sign-in in its own console window
        const r = await runClaudeCmd(['auth', 'login'], { detached: true })
        sendJson(res, 200, { ok: r.ok, message: 'A sign-in window/browser is opening. Finish there, then Refresh.' })
        return
      }
      if (action === 'openai-login') {
        if (!CODEX) { sendJson(res, 503, { ok: false, error: 'OpenAI codex CLI not found' }); return }
        const r = await runCodexCmd(['login'], { detached: true })
        sendJson(res, 200, { ok: r.ok, message: 'ChatGPT sign-in is opening. Finish there, then Refresh.' })
        return
      }
      if (action === 'openai-logout') {
        if (!CODEX) { sendJson(res, 503, { ok: false, error: 'OpenAI codex CLI not found' }); return }
        const r = await runCodexCmd(['logout'])
        sendJson(res, 200, { ok: r.ok, message: r.out || 'Signed out of ChatGPT.' })
        return
      }
      if (action === 'logout') {
        const r = await runClaudeCmd(['auth', 'logout'])
        sendJson(res, 200, { ok: r.ok, message: r.out })
        return
      }
      if (action === 'provider') {
        const p = String(body.provider || '').toLowerCase()
        if (!['claude', 'openai'].includes(p)) { sendJson(res, 400, { ok: false, error: 'provider must be claude|openai' }); return }
        account.provider = p
        saveAccountPrefs()
        redetectCodex()
        sendJson(res, 200, { ok: true, ...(await accountStatus()) })
        return
      }
      if (action === 'override') {
        // per-app credential override for Claude (API key or OAuth setup-token)
        const kind = body.kind === 'oauth' ? 'oauth' : 'api_key'
        const value = String(body.value || '').trim()
        account.overrideKind = value ? kind : null
        account.overrideValue = value || null
        sendJson(res, 200, { ok: true, ...(await accountStatus()) })
        return
      }
      if (action === 'openai-key') {
        account.openaiKey = String(body.value || '').trim() || null
        sendJson(res, 200, { ok: true, ...(await accountStatus()) })
        return
      }
      if (action === 'claude-path') {
        // user pastes the output of `which claude`; validate it exists
        const p = String(body.path || '').trim().replace(/^["']|["']$/g, '')
        if (p && !existsSync(p)) { sendJson(res, 400, { ok: false, error: `No file at "${p}" — paste the exact output of \`which claude\`.` }); return }
        account.claudePath = p || null
        saveAccountPrefs()
        redetectClaude()
        sendJson(res, 200, { ok: true, ...(await accountStatus()) })
        return
      }
      sendJson(res, 404, { ok: false, error: 'unknown account action' })
    })
    return
  }

  if (url.pathname === '/api/grade' && req.method === 'POST') {
    let raw = ''
    req.on('data', c => { raw += c; if (raw.length > 2_000_000) req.destroy() })
    req.on('end', async () => {
      let body
      try { body = JSON.parse(raw) } catch { sendJson(res, 400, { ok: false, error: 'bad JSON' }); return }
      if (!body.prompt) { sendJson(res, 400, { ok: false, error: 'missing prompt' }); return }
      if (account.provider === 'claude' && !CLI_FOUND) { sendJson(res, 503, { ok: false, error: 'claude CLI not found — install Claude Code and log in' }); return }
      if (account.provider === 'openai' && !CODEX) { sendJson(res, 503, { ok: false, error: 'OpenAI codex CLI not found — install Codex and sign in with ChatGPT' }); return }
      const model = body.models?.[account.provider] ?? body.model
      const result = await runClaude(body.prompt, model)
      const effective = model || (await signInStatus()).defaultModel?.id || ''
      noteModelResult(account.provider, effective, result.ok, result.error, result.resolvedModel)
      if (!result.ok) {
        const label = (await signInStatus()).models.find(m => m.id === effective)?.label || (account.provider === 'openai' && effective ? prettyOpenAiModel(effective) : effective)
        result.error = friendlyGradeError(account.provider, label, result.error)
      }
      result.model = effective
      // who marked this answer — saved with the grade and shown on its card
      result.providerLabel = account.provider === 'openai' ? 'ChatGPT' : 'Claude'
      result.modelLabel = account.provider === 'claude'
        ? (result.resolvedModel ? prettyClaudeModel(result.resolvedModel) : claudeLabel(effective))
        : ((await signInStatus()).models.find(m => m.id === effective)?.label || (effective ? prettyOpenAiModel(effective) : 'ChatGPT default model'))
      sendJson(res, result.ok ? 200 : 502, result)
    })
    return
  }

  serveStatic(req, res, distDir)
  }
}

/**
 * Start the server. Returns a Promise<{ server, port }>.
 * - port 0 picks a free port (used by the Electron desktop wrapper).
 * - distDir defaults to ../dist relative to this file (used by `npm run serve`).
 */
export function startServer({ port = PORT, distDir = DIST } = {}) {
  redetectClaude() // apply a remembered manual Claude CLI path
  const server = createServer(makeHandler(distDir))
  return new Promise((resolve) => {
    server.listen(port, () => {
      const actual = server.address().port
      console.log(`\n  ParrotReady server → http://localhost:${actual}`)
      console.log(`  AI grading backend: ${CODEX ? `ChatGPT Codex CLI ✓ (${CODEX})` : 'NOT found — offline/self-score only'}`)
      resolve({ server, port: actual })
    })
  })
}

// Auto-start only when run directly (npm run server / serve), not when imported
// by the Electron main process.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer({ port: PORT, distDir: DIST })
}
