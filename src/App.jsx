import React, { useState } from 'react'
import Home from './screens/Home.jsx'
import ExamLobby from './screens/ExamLobby.jsx'
import ExamRunner from './screens/ExamRunner.jsx'
import GpnLobby from './screens/GpnLobby.jsx'
import GpnSets from './screens/GpnSets.jsx'
import GpnBooklet from './screens/GpnBooklet.jsx'
import PracticeMenu from './screens/PracticeMenu.jsx'
import PracticeSets from './screens/PracticeSets.jsx'
import PracticeRunner from './screens/PracticeRunner.jsx'
import Review from './screens/Review.jsx'
import Settings from './screens/Settings.jsx'
import AiStatus from './components/AiStatus.jsx'
import { assembleExam, assemblePractice, assembleSkillPractice, TYPE_LABELS } from './lib/exam.js'
import { assembleGpnRun, gpnRunTitle, gpnSection } from './lib/gpnPractice.js'
import { recordQuestionResult, setResume } from './lib/storage.js'

/**
 * Tiny state-machine router (no URL routing — keeps the app working
 * identically from file:// and as an installed PWA).
 */
export default function App() {
  const [screen, setScreen] = useState({ name: 'home' })
  const go = (next) => { window.scrollTo(0, 0); setScreen(next) }

  let content = null
  switch (screen.name) {
    case 'home':
      content = <Home go={go} />
      break
    case 'settings':
      content = <Settings key={screen.openAccount ? 'account' : 'plain'} go={go} openAccount={!!screen.openAccount} />
      break
    case 'lobby':
      content = <ExamLobby go={go} />
      break
    case 'gpn-lobby':
      content = <GpnLobby go={go} timed={screen.timed} />
      break
    case 'gpn-section':
      content = <GpnSets go={go} type={screen.type} timed={screen.timed} />
      break
    case 'gpn-booklet':
      content = <GpnBooklet go={go} type={screen.type} timed={screen.timed} />
      break
    case 'gpn-practice': {
      const returnTo = { name: 'gpn-section', type: screen.type, timed: screen.timed }
      if (screen.startNo && !screen.items) {
        // continuous run: build once and keep it in state so re-renders don't rebuild
        setScreen({ ...screen, items: assembleGpnRun(screen.type, screen.startNo, screen.followUp || 0) })
        break
      }
      const count = gpnSection(screen.type).count
      content = (
        <PracticeRunner
          key={`${screen.type}:${screen.startNo}:${screen.runId || ''}`}
          title={screen.startNo ? gpnSection(screen.type).label : screen.title}
          items={screen.items}
          timed={screen.timed}
          continuous={!!screen.startNo}
          checkEach={!!screen.checkEach}
          onAnswered={screen.startNo ? (item, grade) => {
            recordQuestionResult(item.gpnTitle, grade.subjective ? null : grade.score)
            setResume(screen.type, item.gpnNumber + 1)
          } : undefined}
          onQuit={() => go(returnTo)}
          onFinishAll={(items, responses, subjectiveScores, subjectiveResults) => {
            const last = items.at(-1)?.gpnNumber
            const next = screen.startNo && last < count ? { ...screen, items: undefined, startNo: last + 1, runId: Date.now() } : null
            go({ name: 'review', title: screen.startNo ? gpnRunTitle(screen.type, items) : screen.title, items, responses, subjectiveScores, subjectiveResults, returnTo, next })
          }}
        />
      )
      break
    }
    case 'exam': {
      const exam = screen.exam || assembleExam(screen.examNo)
      content = (
        <ExamRunner
          exam={exam}
          onQuit={() => confirm('Quit the exam? Progress will be lost.') && go({ name: 'home' })}
          onFinish={(items, responses) => go({ name: 'review', title: `Full Exam #${exam.examNo}`, items, responses })}
        />
      )
      break
    }
    case 'practice-menu':
      content = <PracticeMenu go={go} />
      break
    case 'practice-sets':
      content = <PracticeSets go={go} type={screen.type} skill={screen.skill} timed={screen.timed} />
      break
    case 'practice': {
      if (!screen.items) {
        const built = screen.skill
          ? assembleSkillPractice(screen.skill, screen.setNo)
          : assemblePractice(screen.type, 5, screen.setNo)
        const base = screen.skill ? `${screen.skill[0].toUpperCase()}${screen.skill.slice(1)} practice` : TYPE_LABELS[screen.type]
        const title = screen.setNo ? `${base} · Set #${screen.setNo}` : `${base} · random`
        // stash items in state so a re-render doesn't rebuild them
        setScreen({ ...screen, items: built.items, title })
        break
      }
      content = (
        <PracticeRunner
          title={screen.title}
          items={screen.items}
          timed={screen.timed}
          onQuit={() => go({ name: 'practice-menu' })}
          onFinishAll={(items, responses, subjectiveScores, subjectiveResults) => go({ name: 'review', title: `${screen.title} (practice)`, items, responses, subjectiveScores, subjectiveResults })}
        />
      )
      break
    }
    case 'review': {
      const h = screen.history // a saved attempt, re-opened from Recent results
      content = (
        <Review
          title={h ? h.title : screen.title}
          items={h ? h.items : screen.items}
          responses={h ? h.responses : screen.responses}
          history={!!h}
          attemptId={h ? h.id : undefined}
          savedSubjectiveScores={h ? h.subjectiveScores : screen.subjectiveScores}
          savedSubjectiveResults={h ? h.subjectiveResults : screen.subjectiveResults}
          onHome={() => go(screen.returnTo || { name: 'home' })}
          returnLabel={screen.returnTo ? 'Done — back to GPN practice' : undefined}
          onContinue={screen.next ? () => go(screen.next) : undefined}
          continueLabel={screen.next ? `▶ Continue from Question ${screen.next.startNo}` : undefined}
        />
      )
      break
    }
    default:
      content = <Home go={go} />
  }

  return <div className="min-h-full px-4 pt-6 pb-14 sm:pt-10">{content}<AiStatus go={go} /></div>
}
