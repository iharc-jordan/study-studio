// Only this module knows how the local calendar is represented. A day in Playa
// del Carmen starts at 05:00 UTC, even when the device changes time zones.
export const DAY = 86_400_000
export const STEPS = ['predict', 'learn', 'practice', 'debrief', 'check', 'reflect', 'done']
export const INTERVALS = [1, 3, 7, 14, 30, 60]
export const CONFIDENCE = ['low', 'medium', 'high', 'unsure']
export const NOTE_KINDS = ['Learning note', 'Field report', 'Question', 'Technical issue']
export const RATINGS = ['met', 'partial', 'again']
export const SCHEMA = 1
export const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
export const copy = value => JSON.parse(JSON.stringify(value))

export function ensure(condition, message = 'That action is no longer available. Reopen the activity.') {
  if (!condition) throw new Error(message)
}

export function text(value, required = true, limit = 4000) {
  ensure(typeof value === 'string' && value.length <= limit, 'Please shorten your response.')
  ensure(!required || value.trim(), 'Enter a response or choose the option to pass.')
  return value.trim()
}

export function timestamp(when) {
  const instant = new Date(when).getTime()
  ensure(Number.isFinite(instant), 'Check the device clock.')
  return new Date(instant - 5 * 60 * 60 * 1000).toISOString().slice(0, -1) + '-05:00'
}

export function shift(day, count) {
  return new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10)
}

export function clock(record, run, stamp) {
  const gap = Math.min(35, Math.max(0, (Date.parse(stamp) - Date.parse(run.touched)) / 1000))
  const day = stamp.slice(0, 10)
  const afterMidnight = Math.min(gap, (Date.parse(stamp) - Date.parse(day + 'T00:00:00-05:00')) / 1000)
  run.touched = stamp
  run.seconds += gap
  for (const [date, seconds] of [[shift(day, -1), gap - afterMidnight], [day, afterMidnight]]) {
    if (seconds <= 0) continue
    let entry = record.activity.find(x => x.day === date && x.course === run.course)
    if (!entry) {
      entry = { day: date, course: run.course, seconds: 0 }
      record.activity.push(entry)
    }
    entry.seconds += seconds
  }
  if (run.mode === 'lesson' && run.stage !== 'predict') markPractice(run, day)
}

export function markPractice(run, day) {
  if (run.mode === 'lesson' && !run.studyDays.includes(day)) run.studyDays.push(day)
}

export function checkEdition(catalog, record) {
  ensure(record?.schema === SCHEMA, 'This study record needs a compatible version of the app.')
  ensure(typeof catalog.edition === 'string' && catalog.edition && record.edition === catalog.edition,
    'This record belongs to a different course edition. Keep the original backup.')
}

// Only trusted course data supplies a prompt, a reference or a URL. Progress
// refers to immutable course items by edition and id, never by imported HTML.
export function lesson(catalog, unit) {
  ensure(typeof unit === 'string', 'Unknown lesson.')
  if (own(catalog.lessons, unit)) return catalog.lessons[unit]
  const extra = own(catalog.extra, unit)
  ensure(extra || own(catalog.listening, unit), 'Unknown lesson.')
  const review = (extra ? catalog.extra : catalog.listening)[unit]
  ensure(own(catalog.lessons, review.lesson), 'This review needs a matching lesson.')
  const material = { ...catalog.lessons[review.lesson], ...review }
  if (extra && catalog.sources.M3 && catalog.sources.M7) material.sources = ['M3', 'M7']
  return material
}

export function card(unit, due, reason) {
  return { unit, due, reason, level: 0, attempts: 0 }
}

function fields(body) {
  const { course, kind } = body
  ensure(['es', 'fire'].includes(course) && NOTE_KINDS.includes(kind), 'Choose a course and note type.')
  return { course, kind, text: text(body.text, true, 1500) }
}

export function addNote(record, body, stamp) {
  record.notes.push({ n: record.notes.length + 1, stamp, ...fields(body) })
}

// Backups use contiguous note numbers. Bind every edit to the complete original
// as numbers can change when a different device deletes a note further up.
export function reviseNote(record, body, remove) {
  const original = body.original
  const note = record.notes[original?.n - 1]
  ensure(note && ['n','stamp','course','kind','text'].every(k => note[k] === original[k]),
    'This note changed on another screen. Copy your edits and reopen the notebook.')
  if (remove) {
    record.notes.splice(note.n - 1, 1)
    record.notes.forEach((entry, i) => { entry.n = i + 1 })
  } else Object.assign(note, fields(body))
}

export function newRun(catalog, unit, course, mode, stage, stamp) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), n => n.toString(16).padStart(2, '0')).join('')
  return {
    id, unit, course, mode, stage, rev: 0, edition: catalog.edition,
    started: stamp, touched: stamp, finished: null, seconds: 0,
    draft: '', draftVersion: 0, form: {}, record: {}, studyDays: [], messages: []
  }
}

export function checkRevision(run, body, checkDraft = false) {
  const changed = run.finished || body.rev !== run.rev
  if (changed || (checkDraft && body.draftVersion !== run.draftVersion)) {
    throw Object.assign(new Error(changed
      ? 'This step changed on another screen. Opening the latest version.'
      : 'The saved draft changed on another screen.'), { code: 'revision_conflict', id: run.id })
  }
}

export function viewHeader(run) {
  const { id, mode, course, unit, rev, stage, finished, draft, draftVersion, form } = run
  return { id, mode, course, unit, rev, stage, finished, draft, draftVersion, form }
}

export function advance(record, run, stage, stamp) {
  run.rev++
  run.stage = stage
  run.draft = ''
  run.draftVersion = 0
  run.form = {}
  if (stage === 'done') run.finished = stamp
  clock(record, run, stamp)
}

export function sortedRuns(record, field) {
  return record.runs.filter(r => r.mode !== 'baseline' && (field === 'finished' ? r.finished : !r.finished))
    .reverse().sort((a, b) => b[field].localeCompare(a[field]))
}
