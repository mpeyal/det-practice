import React, { useEffect, useState } from 'react'
import { getSettings } from '../lib/storage.js'
import { aiAvailable, KNOWN_MODELS } from '../lib/ai.js'

/** Fired by the AI Account dialog when the provider, login or model changes. */
export const AI_STATUS_EVENT = 'parrot-ai-status-changed'
export const announceAiChange = () => window.dispatchEvent(new Event(AI_STATUS_EVENT))

/**
 * Always-visible pill (bottom-left): the model that marks writing/speaking and
 * whether it is online. Offline → click to open Settings, sign in, pick a model.
 */
/**
 * Ask the local server whether the chosen model really answers. `verify:false`
 * returns at once (may report "checking"); `verify:true` waits for a one-word probe
 * when that model has not been checked recently.
 */
let lastProvider = null // the chosen model is stored per provider; learn it once
export async function fetchAiStatus({ refresh = false, verify = true, recheck = false } = {}) {
  if (!lastProvider || refresh) lastProvider = (await (await fetch('/api/status?noverify=1')).json()).provider
  const chosen = getSettings().gradingModels?.[lastProvider] || ''
  const q = new URLSearchParams()
  if (chosen) q.set('model', chosen)
  if (refresh) q.set('refresh', '1')
  if (!verify) q.set('noverify', '1')
  if (recheck) q.set('recheck', '1')
  const j = await (await fetch(`/api/status?${q}`)).json()
  if (!j.ok) throw new Error('status unavailable')
  if (j.provider !== lastProvider) { lastProvider = j.provider; return fetchAiStatus({ verify, recheck }) } // provider switched
  return j
}

export async function readStatus(refresh, verify = true) {
  try {
    const j = await fetchAiStatus({ refresh, verify })
    return { online: j.online, checking: j.checking, busy: j.busy, model: j.modelLabel, provider: j.providerLabel, reason: j.reason }
  } catch {
    // No local grading server (web/PWA build): an Anthropic API key can still grade.
    if (aiAvailable()) {
      const id = getSettings().model
      const label = KNOWN_MODELS.find(m => m.id === id)?.label.split(' — ')[0] || id
      return { online: navigator.onLine, model: `Claude ${label}`, provider: 'API key', reason: navigator.onLine ? '' : 'No internet connection' }
    }
    return { online: false, model: 'No AI connected', provider: '', reason: 'Sign in to Claude or ChatGPT in Settings' }
  }
}

export default function AiStatus({ go }) {
  const [st, setSt] = useState(null)
  useEffect(() => {
    let alive = true
    // quick answer first (may say "checking"), then wait for the real check
    const load = refresh => readStatus(refresh, false).then(s => {
      if (!alive) return
      setSt(s)
      if (s.checking) readStatus(false, true).then(v => { if (alive) setSt(v) })
    })
    load(false)
    const changed = () => load(true)
    const timer = setInterval(() => load(false), 60000)
    window.addEventListener('focus', changed)
    window.addEventListener('online', changed)
    window.addEventListener('offline', changed)
    window.addEventListener(AI_STATUS_EVENT, changed)
    return () => {
      alive = false; clearInterval(timer)
      window.removeEventListener('focus', changed)
      window.removeEventListener('online', changed)
      window.removeEventListener('offline', changed)
      window.removeEventListener(AI_STATUS_EVENT, changed)
    }
  }, [])
  if (!st) return null
  const tip = st.online
    ? `AI marking is online: ${st.model}${st.provider ? ` via ${st.provider}` : ''} answered a test request. Click to change the model.`
    : st.checking ? `Checking that ${st.model} works with your plan…`
    : `AI marking is offline${st.reason ? ` — ${st.reason}` : ''}. Click to sign in and choose a model.`
  const state = st.online ? 'online' : st.checking ? 'checking…' : st.busy ? 'busy' : 'offline'
  return (
    <button data-testid="ai-status" data-online={st.online ? 'true' : 'false'} data-state={st.online ? 'online' : st.checking ? 'checking' : st.busy ? 'busy' : 'offline'} title={tip} aria-label={tip}
      onClick={() => go({ name: 'settings', openAccount: true })}
      className="fixed bottom-3 left-3 z-40 flex max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-full border-2 border-neutral-200 bg-white/95 px-3 py-1.5 text-xs font-extrabold text-neutral-600 shadow-sm backdrop-blur hover:border-[#1cb0f6] cursor-pointer">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.online ? 'bg-[#58cc02] shadow-[0_0_0_3px_#d7ffb8]' : st.checking ? 'animate-pulse bg-neutral-300' : st.busy ? 'bg-amber-400' : 'bg-neutral-400'}`} />
      <span className="truncate">{st.model}</span>
      <span className={st.online ? 'text-[#3f8f00]' : 'text-neutral-400'}>{state}</span>
    </button>
  )
}
