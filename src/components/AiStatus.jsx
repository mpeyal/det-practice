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
export async function readStatus(refresh) {
  try {
    const r = await fetch(`/api/status${refresh ? '?refresh=1' : ''}`)
    const j = await r.json()
    if (!j.ok) throw new Error('status unavailable')
    const chosen = getSettings().gradingModels?.[j.provider] || ''
    const model = chosen
      ? (j.models.find(m => m.id === chosen)?.label || chosen)
      : j.defaultModel?.label
    return { online: j.online, model, provider: j.providerLabel, reason: j.reason }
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
    const load = refresh => readStatus(refresh).then(s => { if (alive) setSt(s) })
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
    ? `AI marking is online: ${st.model}${st.provider ? ` via ${st.provider}` : ''}. Click to change the model.`
    : `AI marking is offline${st.reason ? ` — ${st.reason}` : ''}. Click to sign in and choose a model.`
  return (
    <button data-testid="ai-status" data-online={st.online ? 'true' : 'false'} title={tip} aria-label={tip}
      onClick={() => go({ name: 'settings', openAccount: true })}
      className="fixed bottom-3 left-3 z-40 flex max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-full border-2 border-neutral-200 bg-white/95 px-3 py-1.5 text-xs font-extrabold text-neutral-600 shadow-sm backdrop-blur hover:border-[#1cb0f6] cursor-pointer">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.online ? 'bg-[#58cc02] shadow-[0_0_0_3px_#d7ffb8]' : 'bg-neutral-400'}`} />
      <span className="truncate">{st.model}</span>
      <span className={st.online ? 'text-[#3f8f00]' : 'text-neutral-400'}>{st.online ? 'online' : 'offline'}</span>
    </button>
  )
}
