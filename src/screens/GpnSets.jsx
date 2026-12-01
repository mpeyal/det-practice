import React, { useState } from 'react'
import { assembleGpnPractice, gpnSection, gpnQuestions, gpnModels } from '../lib/gpnPractice.js'
import { getProgress, getCompletedTitles, getResume, getSettings, saveSettings } from '../lib/storage.js'

export default function GpnSets({ go, type, timed }) {
  const section = gpnSection(type)
  const [search, setSearch] = useState('')
  const [followUp, setFollowUp] = useState(0)
  const [checkEach, setCheckEach] = useState(() => !!getSettings().gpnCheckEach)
  const done = getCompletedTitles()
  const progress = getProgress()
  const all = gpnQuestions(type)
  const titleOf = n => assembleGpnPractice(type, n, followUp).title
  // right / wrong / done (writing & speaking) / untried, per question number
  const statusOf = n => {
    const t = titleOf(n)
    if (!done.has(t)) return 'new'
    const c = progress[t]?.correct
    return c === false ? 'wrong' : c === null ? 'done' : 'right'
  }
  const statuses = all.map(q => statusOf(q.number))
  const right = statuses.filter(x => x === 'right').length
  const wrong = statuses.filter(x => x === 'wrong').length
  const tried = statuses.filter(x => x !== 'new').length
  const saved = getResume(type)
  const firstNew = all.find((q, i) => statuses[i] === 'new')?.number
  const resumeNo = saved && saved <= section.count ? saved : saved > section.count ? null : (firstNew || null)
  const start = n => go({ name: 'gpn-practice', type, timed, startNo: n, followUp, checkEach })
  const questions = all.filter(q => `${q.number} ${q.topic || ''}`.toLowerCase().includes(search.toLowerCase()))
  const models = gpnModels(type)
  return (
    <div className="mx-auto w-full max-w-6xl pb-16">
      <button className="mb-4 text-sm font-extrabold text-neutral-400" onClick={() => go({ name: 'gpn-lobby', timed })}>← GPN sections</button>
      <div className="card">
        <p className="text-xs font-extrabold uppercase tracking-widest text-[#1899d6]">GPN DET Sample · booklet p. {section.page}</p>
        <h1 className="mt-2 text-2xl font-black">{section.label}</h1>
        <p className="mt-2 text-sm font-semibold text-neutral-500">All {section.count} numbered samples, in the PDF’s order. {timed ? 'Timers are on.' : 'Take as long as you need.'} Questions run one after another; stop any time to see what you got right or wrong.</p>
        {type === 'interactive_listening' && <p className="mt-2 text-sm text-neutral-500">Four-minute conversations, then a 75-second summary. Partner dialogue uses device speech; the booklet supplies text for this section.</p>}
        {['listen_type', 'listen_then_speak'].includes(type) && <p className="mt-2 text-sm text-neutral-500">Original QR recordings are included for offline listening.</p>}
        {type === 'interactive_reading' && <p className="mt-2 text-sm text-neutral-500">Six linked tasks per passage, including the missing-sentence task. Eight minutes per passage, within the booklet’s 7–8 minute range.</p>}
        {type === 'interactive_writing' && <label className="my-4 block font-bold">Practice follow-up
          <select className="ml-3 rounded-lg border-2 p-2" value={followUp} onChange={e => setFollowUp(Number(e.target.value))}>{[0,1,2].map(n => <option key={n} value={n}>Follow-up {n + 1}</option>)}</select>
          <p className="mt-2 text-xs font-medium text-neutral-500">Every question includes all three printed follow-ups. Choose one for each attempt.</p>
        </label>}
        <div className="mt-5 rounded-2xl bg-[#f1faff] p-4" data-testid="continue-panel">
          <div className="flex flex-wrap items-center gap-3">
            {resumeNo
              ? <button className="btn" onClick={() => start(resumeNo)}>▶ {tried ? `Continue from Question ${resumeNo}` : 'Start from Question 1'}</button>
              : <span className="font-black text-[#3f9a00]">🎉 You reached the end of all {section.count}!</span>}
            {(tried > 0 || !resumeNo) && resumeNo !== 1 && <button className="btn-ghost text-sm" onClick={() => start(1)}>Start again from 1</button>}
            <div className="ml-auto flex flex-wrap gap-2 text-sm font-black">
              <span className="rounded-full bg-[#d7ffb8] px-3 py-1 text-[#3f8f00]">✓ {right} right</span>
              <span className="rounded-full bg-[#ffdfe0] px-3 py-1 text-[#d33131]">✗ {wrong} wrong</span>
              <span className="rounded-full bg-white px-3 py-1 text-neutral-500">{section.count - tried} not tried</span>
            </div>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-neutral-600">
            <input type="checkbox" checked={checkEach} onChange={e => { setCheckEach(e.target.checked); saveSettings({ gpnCheckEach: e.target.checked }) }} />
            Show the answer after each question (off = go straight to the next one, results at the end)
          </label>
        </div>
        <input aria-label="Find question number or title" className="mt-4 w-full rounded-xl border-2 p-3" placeholder="Find a question number or title…" value={search} onChange={e => setSearch(e.target.value)} />
        <p className="mt-4 text-xs font-semibold text-neutral-500">{questions.length} question{questions.length === 1 ? '' : 's'}{search ? ' match' : ''} · tap any number to start from there. Green = right, red = wrong, blue ring = next.</p>
        <div className="my-3 grid gap-1" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(2.4rem, 1fr))' }}>
          {questions.map(q => {
            const st = statusOf(q.number)
            const label = `Question ${q.number}${q.topic ? `: ${q.topic}` : ''}${st === 'new' ? '' : st === 'wrong' ? ' (wrong)' : ' (completed)'}`
            const look = st === 'right' || st === 'done' ? (st === 'right' ? 'border-[#58cc02] bg-[#efffe3] text-[#3f9a00]' : 'border-[#1cb0f6] bg-[#ddf4ff] text-[#1899d6]')
              : st === 'wrong' ? 'border-[#ff4b4b] bg-[#ffdfe0] text-[#d33131]' : 'border-neutral-200 hover:border-[#1cb0f6] hover:bg-[#ecf8ff]'
            return <button key={q.number} data-question={q.number} data-status={st} title={label} aria-label={label}
              className={`h-8 rounded-md border-2 text-xs font-black tabular-nums ${look} ${q.number === resumeNo ? 'ring-2 ring-[#1cb0f6] ring-offset-1' : ''}`}
              onClick={() => start(q.number)}>{q.number}</button>
          })}
        </div>
        {questions.length === 0 && <p className="my-4 text-sm text-neutral-500">No questions match “{search}”.</p>}
        {models.map(m => <details key={m.section} className="my-4 rounded-xl bg-amber-50 p-4"><summary className="cursor-pointer font-bold">Booklet scored sample answer</summary><p className="mt-2 text-xs">This is the booklet’s worked example for this section. It is not an answer key for every prompt.</p>{m.photo && <img className="my-3 max-h-64 rounded-lg" src={`./${m.photo}`} alt="Photo for the booklet’s scored example" />}{m.audio && <audio className="my-3 w-full" controls preload="none" src={`./${m.audio}`} />}<p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{m.text}</p></details>)}
        <button className="btn-ghost mt-3" onClick={() => go({ name: 'gpn-booklet', type, timed })}>View instructions and examples in the PDF</button>
      </div>
    </div>
  )
}
