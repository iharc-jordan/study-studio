import { DAY, lesson, shift, sortedRuns } from './common.mjs'
import { annotate } from './academy.mjs'

function recentAttempt(catalog, run) {
  const { id, unit, course, mode, finished, record: q } = run
  const { title, skill } = lesson(catalog, unit)
  return {
    id, unit, course, mode, finished, title, skill, hint: q.hint, seen: q.seen,
    primed: !!q.primed, rating: q.rating, confidence: q.confidence, note: q.note,
    plays: q.plays, next: q.next, tutored: q.tutored
  }
}

function queue(catalog, record, active, day, pending) {
  const cards = []
  for (const card of record.cards) {
    const { course, title, skill } = lesson(catalog, card.unit)
    if (pending && course === 'fire') continue
    const open = active.some(r => r.mode === 'review' && r.unit === card.unit)
    cards.push({ ...card, course, title, skill, ready: open || card.due <= day })
  }
  function priority(card) {
    const rank = !card.attempts ? record.priority.indexOf(card.unit) : -1
    return rank === -1 ? record.priority.length : rank
  }
  cards.sort((a, b) => Number(b.ready) - Number(a.ready) ||
    Number(a.due > day) - Number(b.due > day) || priority(a) - priority(b) || a.due.localeCompare(b.due))
  // A long imported queue shouldn't crowd out the first new listening check.
  const ready = cards.filter(c => c.ready)
  const audio = ready.filter(c => c.skill === 'Listening')
  const preferred = audio.find(c => c.unit.startsWith('L-') && !record.completed.includes(c.unit.slice(2))) ||
    audio.find(c => c.unit.startsWith('L-')) || audio[0]
  const picks = new Set([
    ready.find(c => c.course === 'fire'),
    ready.find(c => c.course === 'es' && c.skill !== 'Listening'),
    preferred
  ])
  return cards.sort((a, b) => Number(picks.has(b)) - Number(picks.has(a)))
}

function tutorUse(record, start, end) {
  let messages = 0, calls = 0
  for (const run of record.runs) {
    let lastVoice
    for (const msg of run.messages) {
      if (msg.stamp < start || msg.stamp >= end) continue
      if (msg.medium === 'voice') {
        if (lastVoice !== msg.stamp) calls++
        lastVoice = msg.stamp
      } else if (msg.role === 'user') messages++
    }
  }
  return { messages, calls }
}

function pilot(record, day, recent) {
  const first = record.runs.find(r => r.mode !== 'baseline')
  if (!first) return null
  const start = first.started.slice(0, 10), end = shift(start, 7)
  const sessions = recent.filter(r => r.finished >= start && r.finished < end)
  const lessons = sessions.filter(r => r.mode === 'lesson')
  const fresh = sessions.filter(r => r.mode === 'review' && !r.hint && !r.seen && !r.primed)
  const { messages, calls } = tutorUse(record, start, end)
  return {
    start, end, day: Math.max(1, Math.min(8, (Date.parse(day) - Date.parse(start)) / DAY + 1)),
    es: lessons.filter(r => r.course === 'es').length, fire: lessons.filter(r => r.course === 'fire').length,
    fresh: fresh.length, met: fresh.filter(r => r.rating === 'met').length,
    issues: record.notes.filter(n => n.kind === 'Technical issue' && n.stamp >= start && n.stamp < end).length,
    chat: messages, calls, seconds: 0, highest: null
  }
}

export function state(catalog, record, day, pending) {
  const visible = item => !pending || item.course !== 'fire'
  const active = sortedRuns(record, 'touched').filter(visible).map(({ id, unit, course, mode, stage, touched }) =>
    ({ id, unit, course, mode, stage, touched, title: lesson(catalog, unit).title }))
  const recent = sortedRuns(record, 'finished').filter(visible).map(r => recentAttempt(catalog, r))
  const completed = new Set([...record.completed, ...recent.filter(r => r.mode === 'lesson').map(r => r.unit)])
  const lessons = Object.values(catalog.lessons).filter(visible).map(
    ({ id, course, section, skill, title, goal, minutes, sources, modules = [] }) => ({
      id, course, section, skill, title, goal, minutes, sources, modules,
      completed: completed.has(id), legacy: record.completed.includes(id)
    }))
  const cards = queue(catalog, record, active, day, pending)
  const recommended = {}
  for (const course of ['es', 'fire']) {
    recommended[course] = active.find(a => a.course === course && a.mode === 'lesson')?.unit ||
      lessons.find(l => l.course === course && !l.completed)?.id || null
  }
  const { messages } = tutorUse(record, shift(day, -6), shift(day, 1))
  const summary = {
    date: day, edition: record.edition, version: '2.0', installed: record.installed,
    cards, lessons, recommended, active, recent, activity: record.activity,
    meter: { messages, voice: 0, used: null, first: null, measured: null },
    sources: Object.values(catalog.sources).filter(s => !pending || !s.id.startsWith('F')),
    notes: record.notes.filter(n => visible(n) || n.kind === 'Technical issue').reverse(),
    heldNotes: record.notes.filter(n => !visible(n) && n.kind !== 'Technical issue').length,
    roadmap: pending ? [] : catalog.roadmap, origins: [], scenes: catalog.scenes, pilot: pilot(record, day, recent)
  }
  annotate(catalog, record, summary, completed)
  return summary
}
