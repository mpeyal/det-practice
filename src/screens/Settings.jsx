import React, { useEffect, useRef, useState } from 'react'
import { getSettings, saveSettings, getProgress, getHistory, clearAllProgress } from '../lib/storage.js'
import { detectBackend } from '../lib/ai.js'
import { englishVoices, scoreVoice, guessGender, pickVoice, speak, stopSpeaking, ttsSupported, usableVoices } from '../lib/tts.js'
import AccountDialog from '../components/AccountDialog.jsx'

/* ---------- app self-update (desktop app only) ---------- */

function UpdateSection() {
  const desktop = typeof window !== 'undefined' && window.parrot?.isDesktop
  const [ver, setVer] = useState('')
  const [state, setState] = useState('idle') // idle|checking|current|available|downloading|opened|error
  const [info, setInfo] = useState(null)
  const [pct, setPct] = useState(0)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!desktop) return
    window.parrot.version().then(setVer)
    window.parrot.onProgress(p => setPct(Math.round(p * 100)))
    check() // auto-check when Settings opens
  }, []) // eslint-disable-line

  const check = async () => {
    setState('checking'); setErr('')
    try {
      const r = await window.parrot.checkUpdate()
      if (!r.ok) { setState('error'); setErr(r.error); return }
      setInfo(r); setState(r.isNewer ? 'available' : 'current')
    } catch (e) { setState('error'); setErr(String(e.message || e)) }
  }

  const run = async () => {
    setState('downloading'); setPct(0)
    const r = await window.parrot.runUpdate(info.url)
    if (r?.opened) setState('opened') // mac / manual: opened download in browser
    // windows: app quits and the installer runs
  }

  if (!desktop) return null

  return (
    <div>
      <h2 className="font-black">App updates</h2>
      <p className="mt-1 text-sm font-semibold text-neutral-500">
        You’re on <b>v{ver || '…'}</b>. New versions are published automatically — check here to update.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {state !== 'available' && state !== 'downloading' && (
          <button className="btn btn-blue !py-2 text-sm" disabled={state === 'checking'} onClick={check}>
            {state === 'checking' ? 'Checking…' : 'Check for updates'}
          </button>
        )}
        {state === 'current' && <span className="text-sm font-bold text-[#3f8f00]">✓ You have the latest version.</span>}
        {state === 'error' && <span className="text-xs font-bold text-red-500">Couldn’t check: {err}</span>}
        {state === 'opened' && <span className="text-sm font-bold text-[#1899d6]">Download opened in your browser — install it to finish updating.</span>}

        {state === 'available' && (
          <>
            <span className="text-sm font-black text-neutral-700">Update available: v{info.latest}</span>
            <button className="btn !py-2 text-sm" onClick={run}>
              {info.canAutoInstall ? 'Update & restart' : 'Download update'}
            </button>
            {!info.canAutoInstall && <span className="text-xs font-semibold text-neutral-400">(on macOS this opens the download — drag it to Applications to finish)</span>}
          </>
        )}
        {state === 'downloading' && (
          <div className="w-full">
            <div className="pbar !h-3"><div style={{ width: `${pct}%` }} /></div>
            <div className="mt-1 text-xs font-bold text-neutral-500">Downloading v{info?.latest}… {pct}% — it installs silently and the app restarts.</div>
          </div>
        )}
      </div>
    </div>
  )
}

/* ---------- speaker + microphone sound check ---------- */

function SoundCheck() {
  const [speaking, setSpeaking] = useState(false)
  const [speakerError, setSpeakerError] = useState(false)
  const [mic, setMic] = useState('idle') // idle | testing | ok | error
  const [micMsg, setMicMsg] = useState('')
  const [level, setLevel] = useState(0)
  const streamRef = useRef(null), ctxRef = useRef(null), rafRef = useRef(null)

  const stopMic = () => {
    cancelAnimationFrame(rafRef.current)
    streamRef.current?.getTracks().forEach(t => t.stop())
    ctxRef.current?.close?.().catch(() => {})
    streamRef.current = null; ctxRef.current = null
  }
  useEffect(() => () => { stopMic(); stopSpeaking() }, [])

  const testSpeaker = async () => {
    if (!ttsSupported()) return
    setSpeaking(true)
    setSpeakerError(false)
    try {
      const ok = await speak('This is the voice you will hear during the listening questions. If you can hear this clearly, your speaker is working.',
        { rate: getSettings().ttsRate, voice: pickVoice() })
      setSpeakerError(!ok)
    } catch { setSpeakerError(true) }
    finally { setSpeaking(false) }
  }

  const testMic = async () => {
    setMicMsg(''); stopMic()
    if (!navigator.mediaDevices?.getUserMedia) { setMic('error'); setMicMsg('This browser has no microphone support.'); return }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setMic('error'); setMicMsg('The mic needs a secure page — use the desktop app or open the app at http://localhost (not a file:// page).'); return
    }
    setMic('testing')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const Ctx = window.AudioContext || window.webkitAudioContext
      const ctx = new Ctx(); ctxRef.current = ctx
      const analyser = ctx.createAnalyser(); analyser.fftSize = 256
      ctx.createMediaStreamSource(stream).connect(analyser)
      const data = new Uint8Array(analyser.frequencyBinCount)
      setMic('ok')
      const loop = () => {
        analyser.getByteTimeDomainData(data)
        let peak = 0
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128))
        setLevel(Math.min(1, peak / 60))
        rafRef.current = requestAnimationFrame(loop)
      }
      loop()
    } catch (e) {
      setMic('error')
      const n = e?.name
      setMicMsg(
        n === 'NotAllowedError' || n === 'SecurityError' ? 'Microphone blocked. Click the camera/lock icon in the address bar → Allow, then test again. (The embedded preview panel can’t grant the mic — open the app in a real browser tab or the desktop app.)' :
        n === 'NotFoundError' ? 'No microphone was found on this device.' :
        n === 'NotReadableError' ? 'The microphone is being used by another app. Close it and try again.' :
        'Could not access the microphone.')
    }
  }

  const SpeakerIcon = (props) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5.5a9 9 0 0 1 0 13" />
    </svg>
  )
  const MicIcon = (props) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 17v4" /><path d="M8 21h8" />
    </svg>
  )

  return (
    <div>
      <h2 className="font-black">Speaker &amp; microphone</h2>
      <p className="mt-1 text-sm font-semibold text-neutral-500">
        Check your audio before an exam — the speaker plays the listening questions, the microphone records the speaking tasks.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {/* speaker tile */}
        <div className="rounded-2xl border-2 border-[#e8e8e6] p-4">
          <div className="flex items-center gap-2 text-[#1cb0f6]"><SpeakerIcon /><span className="font-black text-neutral-700">Speaker</span></div>
          <p className="mt-1 text-xs font-semibold text-neutral-400">Plays the listening questions.</p>
          <button className="btn btn-blue mt-3 w-full !py-2.5 text-sm" disabled={speaking} onClick={testSpeaker}>
            {speaking ? 'Playing…' : 'Test speaker'}
          </button>
          {!ttsSupported() && <p className="mt-1 text-xs font-bold text-amber-700">No speech synthesis in this browser.</p>}
          {speakerError && <p role="alert" className="mt-2 text-xs font-bold text-amber-700">Playback stopped or could not finish. Try again with Natural US voices selected.</p>}
        </div>

        {/* microphone tile */}
        <div className="rounded-2xl border-2 border-[#e8e8e6] p-4">
          <div className="flex items-center gap-2 text-[#1cb0f6]"><MicIcon /><span className="font-black text-neutral-700">Microphone</span></div>
          <p className="mt-1 text-xs font-semibold text-neutral-400">Records the speaking tasks.</p>
          {mic === 'ok' ? (
            <div className="mt-3">
              <div className="flex items-center gap-2">
                <div className="h-3 flex-1 overflow-hidden rounded-full bg-neutral-200">
                  <div className="h-full rounded-full transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%`, background: level > 0.05 ? '#58cc02' : '#d1d5db' }} />
                </div>
                <span className="whitespace-nowrap text-xs font-black text-[#3f8f00]">{level > 0.05 ? 'Hearing you ✓' : 'Speak…'}</span>
              </div>
              <button className="btn-ghost mt-2 w-full !py-2 text-sm" onClick={() => { stopMic(); setMic('idle'); setLevel(0) }}>Stop test</button>
            </div>
          ) : (
            <button className="btn btn-blue mt-3 w-full !py-2.5 text-sm" disabled={mic === 'testing'} onClick={testMic}>
              {mic === 'testing' ? 'Starting…' : 'Test microphone'}
            </button>
          )}
          {mic === 'error' && <p className="mt-2 text-xs font-bold text-red-500">{micMsg}</p>}
        </div>
      </div>
    </div>
  )
}

/* ---------- voice pickers: separate female & male + variety toggle ---------- */

function VoiceSelect({ label, value, onChange, gender, voices }) {
  const auto = voices.find(v => guessGender(v) === gender) || voices[0]
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-28 text-sm font-extrabold text-neutral-500">{label}</span>
      <select
        className="min-w-0 flex-1 rounded-xl border-2 border-neutral-200 p-2.5 text-sm font-semibold focus:border-[#1cb0f6] focus:outline-none"
        value={value}
        onChange={e => onChange(e.target.value)}
      >
        <option value="">Auto — {auto ? auto.name : 'none found'}</option>
        {voices.map(v => (
          <option key={v.name} value={v.name}>
            {scoreVoice(v) >= 6 ? '★ ' : ''}{v.name} ({v.lang}){guessGender(v) !== 'unknown' ? ` · ${guessGender(v)}` : ''}
          </option>
        ))}
      </select>
      <button
        className="btn-ghost !px-3 !py-2 text-sm"
        onClick={() => {
          const v = voices.find(x => x.name === value) || auto
          speak(`Hi! I am ${v ? v.name.replace(/\(.*?\)/g, '').trim() : 'your device voice'}, and I will read the listening questions for you.`, { voice: v, rate: getSettings().ttsRate })
        }}
      >🔊</button>
    </div>
  )
}

function VoiceSection({ s, setS }) {
  const macDesktop = typeof window !== 'undefined' && window.parrot?.platform === 'darwin' && window.parrot?.say
  const [webVoices, setWebVoices] = useState(englishVoices())
  const [nativeVoices, setNativeVoices] = useState([])
  useEffect(() => {
    const refresh = () => setWebVoices(englishVoices())
    const t = setTimeout(refresh, 400)
    window.speechSynthesis?.addEventListener?.('voiceschanged', refresh)
    // on the Mac desktop app the real engine is Apple `say` — list ITS voices
    if (macDesktop) window.parrot.say.voices().then(vs => setNativeVoices(usableVoices(vs))).catch(() => {})
    return () => { clearTimeout(t); window.speechSynthesis?.removeEventListener?.('voiceschanged', refresh); stopSpeaking() }
  }, []) // eslint-disable-line

  // prefer the native macOS voice list on the desktop app; otherwise the browser's
  const voices = (macDesktop && nativeVoices.length) ? nativeVoices : webVoices
  const natural = voices.filter(v => scoreVoice(v) >= 6).length
  const set = patch => { setS({ ...s, ...patch }); saveSettings(patch) }
  const isMac = macDesktop || /Mac/i.test(navigator.platform || navigator.userAgent)

  return (
    <div>
      <h2 className="font-black">Listening voices</h2>
      <p className="mt-1 text-sm font-semibold text-neutral-500">
        Dictation questions rotate between speakers, and conversations use a female/male pair — like the real test.
      </p>

      {/* engine choice: Studio (American Kokoro clips, bundled — instant &
          identical everywhere) vs System (OS/native voices) */}
      <div className="mt-3 flex gap-2">
        <button
          className={`flex-1 rounded-xl border-2 px-3 py-2 text-sm font-black cursor-pointer ${s.ttsEngine !== 'system' ? 'border-[#58cc02] bg-[#d7ffb8] text-[#3f8f00]' : 'border-neutral-200 bg-white text-neutral-500'}`}
          onClick={() => set({ ttsEngine: 'neural' })}>
          🎧 Natural US voices (recommended)
        </button>
        <button
          className={`flex-1 rounded-xl border-2 px-3 py-2 text-sm font-black cursor-pointer ${s.ttsEngine === 'system' ? 'border-[#1cb0f6] bg-[#ddf4ff] text-[#1899d6]' : 'border-neutral-200 bg-white text-neutral-500'}`}
          onClick={() => set({ ttsEngine: 'system' })}>
          ⚡ System voices
        </button>
      </div>
      <p className="mt-2 text-xs font-semibold text-neutral-400">
        {s.ttsEngine !== 'system'
          ? 'Warm, natural American English voices, built into the app. Instant playback, fully offline, with no download needed. Original booklet recordings keep their original speakers.'
          : 'System voices use American English voices from your device. On the desktop app, macOS uses Apple’s engine (download “Enhanced” voices for the most natural sound).'}
      </p>

      {s.ttsEngine !== 'system' ? (
        <StudioReady />
      ) : (
        <>
          <div className={`mt-3 rounded-xl px-3 py-2 text-sm font-bold ${voices.length > 0 ? 'bg-[#d7ffb8] text-[#3f8f00]' : 'bg-amber-50 text-amber-700'}`}>
            {voices.length > 0
              ? (macDesktop
                  ? `✅ ${voices.length} macOS American English voice${voices.length > 1 ? 's' : ''} available.`
                  : `✅ ${voices.length} American English voice${voices.length > 1 ? 's' : ''} available${natural > 0 ? ` (${natural} natural-quality)` : ''}.`)
              : isMac
                ? 'No American English system voices found. Use Natural US voices, or add a US voice: System Settings ▸ Accessibility ▸ Spoken Content ▸ System Voice ▸ Manage Voices… and download an “Enhanced” voice (e.g. Ava, Evan, Zoe).'
                : 'No American English system voices found. Use Natural US voices above for offline listening.'}
          </div>
          {voices.length > 0 && (
            <div className="mt-3 space-y-2">
              <VoiceSelect label="Female voice" gender="female" voices={voices} value={s.voiceFemale} onChange={v => set({ voiceFemale: v })} />
              <VoiceSelect label="Male voice" gender="male" voices={voices} value={s.voiceMale} onChange={v => set({ voiceMale: v })} />
            </div>
          )}
          <p className="mt-2 text-xs font-semibold text-neutral-400">
            Prefer no setup? <button className="font-black text-[#3f8f00] underline" onClick={() => set({ ttsEngine: 'neural' })}>Use Natural US voices</button> — instant and identical on every device.
          </p>
        </>
      )}

      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm font-bold text-neutral-600">
        <input type="checkbox" className="h-4 w-4 accent-[#58cc02]" checked={s.varyVoices}
          onChange={e => set({ varyVoices: e.target.checked })} />
        Vary the speaker between listening questions (recommended — like the real exam)
      </label>
    </div>
  )
}

/** Studio voices are pre-rendered + bundled — nothing to download; just test. */
function StudioReady() {
  const [testing, setTesting] = useState('')
  const [failed, setFailed] = useState(false)
  const sample = 'My sister walks to work every morning when the weather is nice.'
  useEffect(() => () => stopSpeaking(), [])
  const test = async (gender) => {
    setTesting(gender)
    setFailed(false)
    try { setFailed(!await speak(sample, { rate: getSettings().ttsRate, voice: { neuralGender: gender } })) }
    catch { setFailed(true) }
    finally { setTesting('') }
  }
  return (
    <div className="mt-3 rounded-2xl border-2 border-[#e8e8e6] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-[#d7ffb8] px-2.5 py-0.5 text-xs font-black text-[#3f8f00]">built in · instant · offline</span>
        <button className="btn-ghost !px-3 !py-1.5 text-xs" disabled={!!testing} onClick={() => test('female')}>{testing === 'female' ? '🔊 …' : '🔊 Test female'}</button>
        <button className="btn-ghost !px-3 !py-1.5 text-xs" disabled={!!testing} onClick={() => test('male')}>{testing === 'male' ? '🔊 …' : '🔊 Test male'}</button>
      </div>
      <p className="mt-1.5 text-xs font-semibold text-neutral-400">Heart (female) and Michael (male) · American English. Preview both voices here.</p>
      {failed && <p role="alert" className="mt-2 text-xs font-bold text-amber-700">Playback stopped or could not finish. Tap a voice to try again.</p>}
    </div>
  )
}

/* ---------- main screen ---------- */

export default function Settings({ go, openAccount = false }) {
  const [s, setS] = useState(getSettings())
  const [saved, setSaved] = useState(false)
  const [backend, setBackend] = useState(false)
  const [showAccount, setShowAccount] = useState(openAccount)
  useEffect(() => { detectBackend().then(b => setBackend(!!b)) }, [])

  const save = () => { const { gradingModels, ...settings } = s; saveSettings(settings); setSaved(true); setTimeout(() => setSaved(false), 1500) }

  return (
    <div className="mx-auto w-full max-w-2xl pb-16">
      {showAccount && <AccountDialog onClose={() => setShowAccount(false)} />}
      <button className="mb-4 text-sm font-extrabold text-neutral-400 cursor-pointer" onClick={() => go({ name: 'home' })}>← Back</button>
      <div className="card space-y-6">
        <h1 className="text-2xl font-black">⚙️ Settings</h1>

        <div className="rounded-2xl border-2 border-[#e5e5e5] p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-black">🤖 AI Account {backend ? <span className="ml-1 rounded-full bg-[#d7ffb8] px-2 py-0.5 text-xs text-[#3f8f00]">backend on</span> : <span className="ml-1 rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-400">backend off</span>}</h2>
              <p className="mt-0.5 text-sm font-semibold text-neutral-500">Choose Claude or ChatGPT Codex and sign in to the account you want to use for AI marking.</p>
            </div>
            <button className="btn !px-4 !py-2 text-sm" onClick={() => setShowAccount(true)}>Manage</button>
          </div>
          {!backend && <p className="mt-2 text-xs font-bold text-amber-700">Account switching needs the local backend — run <b>npm run serve</b> and open the app on localhost:8000.</p>}
        </div>

        <UpdateSection />

        <SoundCheck />

        <VoiceSection s={s} setS={setS} />

        <div>
          <h2 className="font-black">Listening voice speed (default)</h2>
          <div className="mt-2 flex gap-2">
            {[0.75, 1, 1.25].map(r => (
              <button key={r} onClick={() => { setS({ ...s, ttsRate: r }); saveSettings({ ttsRate: r }) }}
                className={`rounded-xl px-4 py-2 font-black cursor-pointer ${s.ttsRate === r ? 'bg-[#ddf4ff] text-[#1899d6]' : 'bg-neutral-100 text-neutral-400'}`}>
                {r}×
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs font-semibold text-neutral-400">Use 1× for the original voice pace. Speed changes apply to the next playback, including previews above.</p>
        </div>

        <div className="flex items-center justify-between gap-3">
          <button className="btn" onClick={save}>{saved ? '✓ Saved' : 'Save settings'}</button>
        </div>

        <StartFresh go={go} />
      </div>
    </div>
  )
}

/** Everything solved is saved on this device; this lets anyone start over. */
function StartFresh({ go }) {
  const solved = Object.keys(getProgress()).length
  const results = getHistory().length
  const reset = includeSettings => {
    const msg = includeSettings
      ? 'Reset everything? This deletes all solved questions, saved results, and your settings (voices, speed, AI account/API key). This cannot be undone.'
      : `Clear all progress? This deletes ${solved} solved question${solved === 1 ? '' : 's'} and ${results} saved result${results === 1 ? '' : 's'}. Your settings stay. This cannot be undone.`
    if (!confirm(msg)) return
    clearAllProgress({ includeSettings })
    go({ name: 'home' })
  }
  return (
    <div className="rounded-2xl border-2 border-neutral-200 p-4">
      <h2 className="font-black">Saved progress</h2>
      <p className="mt-1 text-sm font-semibold text-neutral-500">
        Everything you solve is saved on this device automatically: <b>{solved}</b> solved question{solved === 1 ? '' : 's'}, <b>{results}</b> recent result{results === 1 ? '' : 's'} you can reopen.
      </p>
      <p className="mt-1 text-xs font-semibold text-neutral-400">Sharing this computer, or want a clean slate? Clear it below to start fresh.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-ghost text-sm !text-red-500" onClick={() => reset(false)}>Clear progress &amp; start fresh</button>
        <button className="btn-ghost text-sm !text-red-400" onClick={() => reset(true)}>Reset everything (incl. settings)</button>
      </div>
    </div>
  )
}
