import {
  CONFIDENCE, INTERVALS, RATINGS, STEPS, addNote, advance, card,
  ensure, lesson, newRun, own, shift, text, viewHeader
} from './common.mjs'
import { comparedToday, focus, startBaseline } from './academy.mjs'

function selectCase(catalog, record, material, replacing) {
  const unit = material.id
  const history = record.runs.filter(r => r.unit === unit).sort((a, b) =>
    (a.finished || '').localeCompare(b.finished || ''))
  const used = [], reserved = new Set()
  for (const run of history) {
    used.push(...(run.record.unscoredClips || []))
    if (run.finished) used.push(run.record.case)
    else reserved.add(run.record.case)
  }
  const targets = material.cases.some(c => c.probe) ? focus(catalog, record, unit).map(t => t.sample) : []
  const options = []
  material.cases.forEach((candidate, i) => {
    if (reserved.has(i) || (replacing && !candidate.audio)) return
    const match = targets.indexOf(candidate.probe)
    options.push({
      i, uses: used.filter(n => n === i).length, target: match < 0 ? targets.length : match,
      last: used.lastIndexOf(i)
    })
  })
  ensure(options.length, replacing ? 'No alternate recording is available.' : 'Finish the other activity first.')
  const pick = options.sort((a, b) => a.uses - b.uses || a.target - b.target || a.last - b.last || a.i - b.i)[0]
  return { case: pick.i, seen: pick.uses > 0 }
}

export function begin(catalog, record, body, stamp, pending) {
  const { unit, mode = 'lesson' } = body
  if (unit === 'academy') return startBaseline(catalog, record, stamp)
  ensure(mode === 'review' || mode === 'lesson', 'Choose a lesson or review.')
  const material = lesson(catalog, unit)
  ensure(!pending || material.course !== 'fire', 'Finish your fire baseline first. Open Bomberos to resume.')
  const open = record.runs.find(r => r.unit === unit && r.mode === mode && !r.finished)
  if (open) return open
  const scheduled = record.cards.find(c => c.unit === unit)
  if (mode === 'review') ensure(scheduled && scheduled.due <= stamp.slice(0, 10), 'This review is scheduled for later.')
  else ensure(own(catalog.lessons, unit), 'This activity is available in Review.')
  const run = newRun(catalog, unit, material.course, mode, mode === 'review' ? 'check' : 'predict', stamp)
  run.record = {
    ...selectCase(catalog, record, material, false),
    dueBefore: scheduled?.due || null, plays: 0, hint: false, tutored: false
  }
  record.runs.push(run)
  return run
}

export function lessonView(catalog, record, run) {
  const material = lesson(catalog, run.unit)
  const { stage, record: q, course, started, touched, seconds, edition } = run
  const { title, section, skill, minutes, goal, exercise } = material
  const task = material.cases[q.case]
  const result = { ...viewHeader(run), started, touched, seconds, edition, minutes }
  if (stage === 'check') {
    // Construct a short allowlist. Never send a model, rubric, previous
    // coaching, transcript, activity note or question index to the recall UI.
    return {
      ...result, title: course === 'fire' ? 'Recall check' : 'Your turn',
      record: { plays: q.plays, seen: q.seen }, prompt: task.prompt, audio: !!task.audio
    }
  }
  const messages = run.messages.slice(-80).map(({ role, text, medium }) => ({ role, text, medium }))
  Object.assign(result, { title, section, skill, record: q, messages })
  if (course === 'fire' && stage !== 'done') {
    result.focus = focus(catalog, record, run.unit)
    result.jurisdiction = material.jurisdiction || null
    if (stage !== 'predict') result.connection = material.connection || null
  }
  if (['learn', 'debrief', 'reflect', 'done'].includes(stage)) {
    result.refs = material.sources.map(id => catalog.sources[id])
  }
  switch (stage) {
    case 'predict':
      return { ...result, goal, scene: material.scene }
    case 'learn':
      return {
        ...result, goal, teach: material.teach, example: material.example,
        visual: material.visual || null, chunks: material.chunks || null
      }
    case 'practice':
      return { ...result, exercise, listen: material.listen || null }
    case 'debrief':
      return { ...result, exercise, debrief: material.debrief }
    case 'reflect':
    case 'done':
      return { ...result, caseData: task, field: material.field }
    default:
      throw new Error('Unrecognized lesson step.')
  }
}

function primed(catalog, record, material, day) {
  const related = material.lesson || material.id
  if (record.runs.some(r => r.mode === 'lesson' && r.unit === related && r.studyDays.includes(day))) return true
  return material.course === 'fire' && comparedToday(catalog, record, related, day)
}

export function scheduleReview(q, mode, previousLevel, day) {
  const eligible = mode === 'review' && q.rating === 'met' && !q.hint && !q.primed && q.dueBefore <= day
  const level = eligible ? Math.min(INTERVALS.length - 1, previousLevel + 1) : 0
  const interval = INTERVALS[level]
  let reason = { met: 'Space the recall', partial: 'Repair one gap', again: 'Try a new example' }[q.rating]
  if (q.hint) reason = 'After help'
  if (q.primed) reason = 'After same-day practice'
  return { level, interval, reason, next: shift(day, interval) }
}

function finish(catalog, record, run, body, day) {
  const q = run.record
  ensure(!q.passed || body.rating === 'again', 'A skipped question stays in review.')
  ensure(RATINGS.includes(body.rating), 'Choose a result to schedule your review.')
  const note = text(body.text, false)
  q.note = note
  q.rating = body.rating
  q.hint ||= !!body.help
  // Equal due dates use scheduling order, so a card that just received a
  // new due date goes behind earlier cards already waiting for that date.
  const index = record.cards.findIndex(c => c.unit === run.unit)
  const scheduled = index < 0 ? card(run.unit, day, '') : record.cards.splice(index, 1)[0]
  const { level, interval, next, reason } = scheduleReview(q, run.mode, scheduled.level, day)
  Object.assign(q, { interval, next, reason })
  Object.assign(scheduled, { level, due: next, reason, attempts: scheduled.attempts + 1 })
  record.cards.push(scheduled)
  if (run.mode === 'lesson' && run.course === 'es') {
    const audio = 'L-' + run.unit
    if (own(catalog.listening, audio) && !record.cards.some(c => c.unit === audio)) {
      record.cards.push(card(audio, shift(day, 1), 'Listen in a new setting'))
    }
  }
}

export function submitLesson(catalog, record, run, body, stamp) {
  const { stage, record: q } = run
  const day = stamp.slice(0, 10)
  if (stage === 'predict' || stage === 'practice') {
    q[stage] = text(body.text, false)
    if (stage === 'practice') q.practiceHelp = !!body.help
  } else if (stage === 'check') {
    const material = lesson(catalog, run.unit)
    ensure(!material.cases[q.case].audio || q.plays > 0, 'Play the message first, or leave this check for later.')
    const answer = text(body.text)
    ensure(CONFIDENCE.includes(body.confidence), 'Choose your confidence before revealing the example.')
    q.answer = answer
    q.passed = !!body.passed || /^i don['’]t recall[. ]*$/i.test(answer)
    q.confidence = body.confidence
    q.hint = !!body.help
    q.answerAt = stamp
    if (run.mode === 'review') q.primed = primed(catalog, record, material, day)
  } else if (stage === 'reflect') {
    finish(catalog, record, run, body, day)
  }
  advance(record, run, STEPS[STEPS.indexOf(stage) + 1], stamp)
}

export function audioLine(catalog, run) {
  ensure(run.mode !== 'baseline', 'Audio is unavailable during the fire baseline.')
  const material = lesson(catalog, run.unit)
  const q = run.record
  if (run.stage === 'check') {
    ensure(q.plays < 2, 'Both plays have been used.')
    const line = material.cases[q.case].audio
    ensure(line, 'No audio on this step.')
    return line
  }
  ensure(run.stage === 'practice' && material.listen, 'No audio on this step.')
  return material.listen
}

export function replaceAudio(catalog, record, run, stamp) {
  ensure(run.mode === 'review' && run.stage === 'check', 'Only listening checks can change recordings.')
  const material = lesson(catalog, run.unit)
  const q = run.record
  ensure(material.cases[q.case].audio, 'Only listening checks can change recordings.')
  const replacement = selectCase(catalog, record, material, true)
  q.unscoredClips ||= []
  q.unscoredClips.push(q.case)
  Object.assign(q, replacement, { plays: 0 })
  advance(record, run, 'check', stamp)
  addNote(record, {
    course: 'es', kind: 'Technical issue',
    text: run.unit + ' · Listening recording replaced after an audio problem. No score recorded.'
  }, stamp)
}
