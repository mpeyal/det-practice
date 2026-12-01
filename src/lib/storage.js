// LocalStorage-backed settings + attempt history.

const SETTINGS_KEY = 'det.settings'
const HISTORY_KEY = 'det.history'
// Compact, uncapped record of every practice/question the user has finished,
// keyed by attempt title. History keeps only the latest 40 full attempts, so
// solved marks live here and survive no matter how many questions are done.
const PROGRESS_KEY = 'det.progress'
// Where each GPN section's continuous run should resume: { [type]: nextQuestionNo }
const RESUME_KEY = 'det.resume'

const DEFAULT_SETTINGS = {
  apiKey: '',            // Anthropic API key (can also come from VITE_ANTHROPIC_API_KEY)
  model: 'claude-sonnet-5',
  ttsRate: 1,            // default playback speed
  // 'neural' = Studio voices: American Kokoro voices BUNDLED as AAC, so
  // they play instantly (realtime), sound identical on every platform, work
  // offline, and need no download. 'system' = OS/native voices (also instant).
  ttsEngine: 'neural',
  voiceFemale: '',       // pinned female voice ('' = auto best)
  voiceMale: '',         // pinned male voice ('' = auto best)
  varyVoices: true,      // rotate speakers across listening questions
}

export function getSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}) }
  } catch { return { ...DEFAULT_SETTINGS } }
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
  return next
}

/** Effective API key: env var (baked at build time) wins unless user set one in Settings. */
export function getApiKey() {
  const s = getSettings()
  return s.apiKey || import.meta.env.VITE_ANTHROPIC_API_KEY || ''
}

export function getHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [] } catch { return [] }
}

/** Object URLs (mic recordings) can't survive a reload — drop them before saving. */
export function stripResponses(responses) {
  const out = {}
  for (const [k, v] of Object.entries(responses || {})) {
    if (v && typeof v === 'object') {
      const c = { ...v }
      if (c.url) c.url = null
      if (Array.isArray(c.answers)) c.answers = c.answers.map(a => (a && a.url ? { ...a, url: null } : a))
      out[k] = c
    } else out[k] = v
  }
  return out
}

/**
 * Insert or replace an attempt by its id. Attempts now carry the full items +
 * responses + subjectiveScores so "Recent results" can re-open the whole
 * review. localStorage is bounded, so cap the count and drop the oldest
 * attempts if we hit the quota.
 */
export function upsertAttempt(attempt) {
  let h = getHistory().filter(a => a.id !== attempt.id)
  h.unshift({ ...attempt, date: attempt.date || new Date().toISOString() })
  h = h.slice(0, 40)
  recordProgress(attempt)
  while (h.length) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h)); return }
    catch { h.pop() } // quota exceeded — drop the oldest and retry
  }
}

export function clearHistory() {
  localStorage.removeItem(HISTORY_KEY)
}

/** { [title]: { best, last, date } } — seeded once from older history. */
export function getProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROGRESS_KEY))
    if (saved && typeof saved === 'object') return saved
  } catch { /* fall through and rebuild */ }
  const seeded = {}
  for (const a of [...getHistory()].reverse()) {
    if (!a?.title) continue
    const prev = seeded[a.title]
    const score = Number.isFinite(a.overall) ? a.overall : null
    seeded[a.title] = { best: Math.max(prev?.best ?? -Infinity, score ?? -Infinity), last: score, date: a.date || null }
    if (!Number.isFinite(seeded[a.title].best)) seeded[a.title].best = null
  }
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(seeded)) } catch { /* storage full */ }
  return seeded
}

// A whole continuous run ("GPN · Read and Select · Questions 12–40") is kept in
// history for reopening, but solved marks are stored per question as each one
// is answered (recordQuestionResult), so the run title itself is not a "solved" entry.
const isGpnRunTitle = title => title.startsWith('GPN · ') && !/ · Question \d/.test(title)

function recordProgress(attempt) {
  if (!attempt?.title || isGpnRunTitle(attempt.title)) return
  const progress = getProgress()
  const prev = progress[attempt.title]
  const score = Number.isFinite(attempt.overall) ? attempt.overall : null
  const best = [prev?.best, score].filter(Number.isFinite)
  progress[attempt.title] = { best: best.length ? Math.max(...best) : null, last: score, date: attempt.date || new Date().toISOString() }
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)) } catch { /* storage full; history still saved */ }
}

/**
 * Save one answered question immediately (continuous GPN runs), so right/wrong
 * marks survive even if the app is closed mid-run. score is 0..1, or null for
 * writing/speaking that is graded later.
 */
export function recordQuestionResult(title, score) {
  if (!title) return
  const progress = getProgress()
  const prev = progress[title]
  const s = Number.isFinite(score) ? score : null
  const best = [prev?.best, s].filter(Number.isFinite)
  progress[title] = { best: best.length ? Math.max(...best) : null, last: s, correct: s == null ? null : s >= 0.85, date: new Date().toISOString() }
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)) } catch { /* storage full */ }
}

export function getResume(type) {
  try { const n = JSON.parse(localStorage.getItem(RESUME_KEY))?.[type]; return Number.isInteger(n) ? n : null } catch { return null }
}

export function setResume(type, nextNo) {
  let all = {}
  try { all = JSON.parse(localStorage.getItem(RESUME_KEY)) || {} } catch { /* reset */ }
  all[type] = nextNo
  try { localStorage.setItem(RESUME_KEY, JSON.stringify(all)) } catch { /* storage full */ }
}

/** Titles of everything the user has completed on this device. */
export function getCompletedTitles() {
  const titles = new Set(Object.keys(getProgress()))
  for (const a of getHistory()) if (a?.title) titles.add(a.title)
  return titles
}

/** Start fresh: forget solved questions and results. Settings are kept unless asked. */
export function clearAllProgress({ includeSettings = false } = {}) {
  localStorage.removeItem(HISTORY_KEY)
  localStorage.setItem(PROGRESS_KEY, '{}')
  localStorage.removeItem(RESUME_KEY)
  if (includeSettings) {
    localStorage.removeItem(SETTINGS_KEY)
    localStorage.removeItem('det.models')
  }
}
