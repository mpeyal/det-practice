import React, { useState } from 'react'
import { assembleGpnPractice, gpnSection, gpnQuestions, gpnModels } from '../lib/gpnPractice.js'
import { getCompletedTitles } from '../lib/storage.js'

export default function GpnSets({ go, type, timed }) {
  const section = gpnSection(type)
  const [search, setSearch] = useState('')
  const [followUp, setFollowUp] = useState(0)
  const done = getCompletedTitles()
  const questions = gpnQuestions(type).filter(q => `${q.number} ${q.topic || ''}`.toLowerCase().includes(search.toLowerCase()))
  const models = gpnModels(type)
  return (
    <div className="mx-auto w-full max-w-6xl pb-16">
      <button className="mb-4 text-sm font-extrabold text-neutral-400" onClick={() => go({ name: 'gpn-lobby', timed })}>← GPN sections</button>
      <div className="card">
        <p className="text-xs font-extrabold uppercase tracking-widest text-[#1899d6]">GPN DET Sample · booklet p. {section.page}</p>
        <h1 className="mt-2 text-2xl font-black">{section.label}</h1>
        <p className="mt-2 text-sm font-semibold text-neutral-500">All {section.count} numbered samples, in the PDF’s order. {timed ? 'Timers are on.' : 'Take as long as you need.'} Answers and feedback appear after each question.</p>
        {type === 'interactive_listening' && <p className="mt-2 text-sm text-neutral-500">Four-minute conversations, then a 75-second summary. Partner dialogue uses device speech; the booklet supplies text for this section.</p>}
        {['listen_type', 'listen_then_speak'].includes(type) && <p className="mt-2 text-sm text-neutral-500">Original QR recordings are included for offline listening.</p>}
        {type === 'interactive_reading' && <p className="mt-2 text-sm text-neutral-500">Six linked tasks per passage, including the missing-sentence task. Eight minutes per passage, within the booklet’s 7–8 minute range.</p>}
        {type === 'interactive_writing' && <label className="my-4 block font-bold">Practice follow-up
          <select className="ml-3 rounded-lg border-2 p-2" value={followUp} onChange={e => setFollowUp(Number(e.target.value))}>{[0,1,2].map(n => <option key={n} value={n}>Follow-up {n + 1}</option>)}</select>
          <p className="mt-2 text-xs font-medium text-neutral-500">Every question includes all three printed follow-ups. Choose one for each attempt.</p>
        </label>}
        <input aria-label="Find question number or title" className="mt-4 w-full rounded-xl border-2 p-3" placeholder="Find a question number or title…" value={search} onChange={e => setSearch(e.target.value)} />
        <p className="mt-4 text-xs font-semibold text-neutral-500">{questions.length} question{questions.length === 1 ? '' : 's'}{search ? ' match' : ''} · tap a number to start. Hover a box to see its title.</p>
        <div className="my-3 grid gap-1" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(2.4rem, 1fr))' }}>
          {questions.map(q => {
            const practice = assembleGpnPractice(type, q.number, followUp)
            const completed = done.has(practice.title)
            const label = `Question ${q.number}${q.topic ? `: ${q.topic}` : ''}${completed ? ' (completed)' : ''}`
            return <button key={q.number} data-question={q.number} title={label} aria-label={label} className={`h-8 rounded-md border-2 text-xs font-black tabular-nums ${completed ? 'border-[#58cc02] bg-[#efffe3] text-[#3f9a00]' : 'border-neutral-200 hover:border-[#1cb0f6] hover:bg-[#ecf8ff]'}`} onClick={() => go({ name: 'gpn-practice', type, timed, setNo: q.number, ...practice })}>{q.number}</button>
          })}
        </div>
        {questions.length === 0 && <p className="my-4 text-sm text-neutral-500">No questions match “{search}”.</p>}
        {models.map(m => <details key={m.section} className="my-4 rounded-xl bg-amber-50 p-4"><summary className="cursor-pointer font-bold">Booklet scored sample answer</summary><p className="mt-2 text-xs">This is the booklet’s worked example for this section. It is not an answer key for every prompt.</p>{m.photo && <img className="my-3 max-h-64 rounded-lg" src={`./${m.photo}`} alt="Photo for the booklet’s scored example" />}{m.audio && <audio className="my-3 w-full" controls preload="none" src={`./${m.audio}`} />}<p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{m.text}</p></details>)}
        <button className="btn-ghost mt-3" onClick={() => go({ name: 'gpn-booklet', type, timed })}>View instructions and examples in the PDF</button>
      </div>
    </div>
  )
}
