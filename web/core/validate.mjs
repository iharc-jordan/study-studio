// Validate the complete, untrusted JSON before an import can replace a device's
// record. Only learner data is accepted. Prompts and links come from the app.
import {
  CONFIDENCE, INTERVALS, NOTE_KINDS, RATINGS, STEPS, checkEdition,
  ensure, lesson, own, shift, timestamp
} from './common.mjs'
import { CHOICES, EXPOSURE, MEMORY, comparison, priorExposure, validateBank, verifyGroup } from './academy.mjs'

function valid(value) {
  ensure(value, 'This study record is incomplete or inconsistent. Keep your current copy.')
}
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null)
const bool = x => typeof x === 'boolean'
const integer = n => Number.isSafeInteger(n) && n >= 0
const seconds = n => Number.isFinite(n) && n >= 0
const string = (s, length = 4000, required = false) =>
  typeof s === 'string' && s.length <= length && (!required || s.trim().length > 0)
const date = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && shift(d, 0) === d
const stamp = s => typeof s === 'string' && s.length === 29 && Number.isFinite(Date.parse(s)) && timestamp(s) === s

function shape(value, required, optional = []) {
  valid(isObject(value) && required.every(key => own(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key)))
}

function unique(array, project = value => value) {
  valid(Array.isArray(array) && new Set(array.map(project)).size === array.length)
}

const present = value => typeof value === 'string' && value.trim().length > 0

function validateSources(catalog) {
  const { sources, bank } = catalog
  valid(Object.keys(sources).length >= 181)
  for (const [id, source] of Object.entries(sources)) {
    valid(id === source.id && /^(ES-|F-|M\d)/.test(id) && [source.title, source.locator, source.scope].every(present))
    valid(date(source.checked))
    const url = new URL(source.url)
    valid(url.protocol === 'https:' && !url.username && !url.password)
  }
  unique(bank.sources, r => r.id)
  for (const source of bank.sources) {
    valid(source.id.startsWith('F-') && present(source.code) && present(source.revision))
    const registered = sources[source.id]
    valid(['code', 'revision', 'title', 'scope', 'url', 'locator', 'checked'].every(k => registered[k] === source[k]))
  }
}

function validateCourse(catalog) {
  const { lessons, extra, listening, roadmap, scenes, sources } = catalog
  unique(roadmap, module => module.id)
  const modules = new Set(roadmap.map(m => m.id)), covered = new Set(), clips = new Set()
  valid(modules.size >= 72)
  for (const module of roadmap) {
    valid(/^F\d+$/.test(module.id) && present(module.subject) && module.requires.every(id => modules.has(id)))
    valid(module.objectives.length === 3 && module.objectives.every(o => present(o.target) && present(o.legacyStatus)))
  }
  for (const [course, prefix, minimum] of [['es', 'ES', 28], ['fire', 'F', 80]]) {
    const units = Object.values(lessons).filter(l => l.course === course)
    valid(units.length >= minimum)
    units.forEach((item, i) => valid(item.id === prefix + String(i + 1).padStart(2, '0')))
  }
  function newClip(line) {
    valid(present(line))
    const normalized = line.trim().toLowerCase()
    valid(!clips.has(normalized))
    clips.add(normalized)
  }
  for (const [id, item] of Object.entries(lessons)) {
    valid(item.id === id && ['es', 'fire'].includes(item.course) && integer(item.minutes) && item.minutes > 0)
    valid(['section', 'goal', 'scene', 'teach', 'example', 'exercise', 'debrief', 'field'].every(k => present(item[k])))
    valid(item.sources.length && item.sources.every(k => own(sources, k) && (item.course === 'fire' || !k.startsWith('F'))))
    if (item.course === 'es') {
      newClip(item.listen)
      valid(own(listening, 'L-' + id))
    } else {
      valid(item.modules.length && item.modules.every(k => modules.has(k)))
      item.modules.forEach(k => covered.add(k))
      valid(!item.track || ['updates', 'refresh', 'expansion', 'mexico'].includes(item.track))
      valid(item.cases.length >= 3)
    }
  }
  valid(covered.size === modules.size && Object.keys(extra).length >= 15)
  for (const [id, review] of Object.entries(listening)) {
    valid(review.id === id && id === 'L-' + review.lesson && lessons[review.lesson]?.course === 'es')
    valid(review.skill === 'Listening' && review.cases.length >= 3)
    for (const example of review.cases) newClip(example.audio)
  }
  for (const [id, review] of Object.entries(extra)) {
    valid(review.id === id && /^R-[A-Za-z0-9-]+$/.test(id) && lessons[review.lesson]?.course === 'es')
  }
  for (const item of [...Object.values(lessons), ...Object.values(extra), ...Object.values(listening)]) {
    valid(present(item.title) && present(item.skill) && item.cases.length >= 2)
    unique(item.cases, task => JSON.stringify([task.prompt, task.audio]))
    for (const task of item.cases) {
      valid(present(task.prompt) && present(task.model) && task.criteria.length && task.criteria.every(present))
      valid(!!task.audio === (item.skill === 'Listening' && !!item.lesson))
    }
  }
  valid(scenes.length >= 10)
  for (const scene of scenes) {
    valid(lessons[scene.lesson]?.course === 'es' && present(scene.title) && present(scene.setting) && scene.turns.length >= 2)
    for (const line of scene.turns) {
      valid(present(line.say) && present(line.meaning) && line.options.some(o => o.ok))
      valid(line.options.every(o => bool(o.ok) && [o.reply, o.response, o.note].every(present)))
    }
  }
}

// Run once when opening the bundled catalog or a cached offline copy. This
// checks structural completeness and references, not the truth of a source.
export function validateCatalog(catalog) {
  try {
    valid(present(catalog.edition) && present(catalog.bank.edition))
    validateSources(catalog)
    validateCourse(catalog)
    validateBank(catalog)
  } catch {
    throw new Error('The course catalog is incomplete or damaged. Reload the app before studying.')
  }
  return true
}

export function draftForm(run, body) {
  const form = { ...run.form }
  const choose = (field, options, nullable = true) => {
    if (!own(body, field)) return
    ensure(options.includes(body[field]) || (nullable && body[field] === null), 'Check the response details.')
    form[field] = body[field]
  }
  if (['probe', 'practice', 'check', 'reflect'].includes(run.stage) && own(body, 'help')) form.help = !!body.help
  if (run.stage === 'probe' || run.stage === 'check') choose('confidence', CONFIDENCE)
  if (run.stage === 'probe') {
    choose('memory', MEMORY)
    choose('exposure', EXPOSURE)
  }
  if (run.stage === 'compare') {
    if (own(body, 'changed')) form.changed = !!body.changed
    choose('rating', ['', ...CHOICES], false)
  }
  return form
}

function validateForm(run) {
  valid(isObject(run.form))
  const allowed = draftForm({ stage: run.stage, form: {} }, run.form)
  valid(Object.keys(run.form).every(k => own(allowed, k) && run.form[k] === allowed[k]))
  if (run.draftVersion === 0) valid(run.draft === '' && Object.keys(run.form).length === 0)
  if (run.finished) valid(run.draftVersion === 0)
}

function validateSeed(catalog, record) {
  unique(record.completed)
  valid(record.completed.every(unit => typeof unit === 'string' && own(catalog.lessons, unit)))
  valid(integer(record.legacyCount))
  unique(record.priority)
  for (const unit of record.priority) lesson(catalog, unit)
  unique(record.prior)
  const ids = new Set(catalog.bank.items.map(item => item.id))
  valid(record.prior.every(id => ids.has(id)))
  unique(record.focus, x => x.unit)
  for (const item of record.focus) {
    shape(item, ['id', 'unit', 'rank'])
    valid(typeof item.id === 'string' && /^[A-Za-z0-9._-]{1,30}$/.test(item.id) &&
      typeof item.unit === 'string' && catalog.lessons[item.unit]?.course === 'fire' && [3, 4].includes(item.rank))
  }
}

function validateBaseline(catalog, record, run) {
  const { bank } = catalog, q = run.record
  valid(run.unit === 'academy' && run.course === 'fire' && !run.messages.length && !run.studyDays.length)
  shape(q, ['answers', 'marks', 'variants'], run.finished ? [] : ['prep'])
  valid(Array.isArray(q.answers) && Array.isArray(q.marks) && isObject(q.variants))
  const submitted = q.answers.length, compared = q.marks.length
  valid(compared <= submitted && submitted <= bank.items.length)
  valid(run.rev === submitted + compared + Object.keys(q.variants).length)
  // Reconstruct legal group boundaries. No backup can skip an unanswered
  // item or promote a partial set directly to its comparison screen.
  let required = 0, comparisonLimit = 0
  for (let i = 0; i < submitted; i++) {
    const x = bank.items[i], a = q.answers[i]
    if (i === 0 || bank.items[i - 1].group !== x.group) required = i
    shape(a, ['id', 'at', 'unit', 'objective', 'form', 'text', 'confidence', 'memory', 'exposure',
      'help', 'deferred', 'missed', 'deferral'])
    valid(a.id === x.id && a.unit === x.unit && a.objective === x.objective &&
      a.form === (q.variants[x.id] || 'C') && stamp(a.at))
    valid(bool(a.missed) && bool(a.deferred) && !(a.missed && a.deferred) && bool(a.help))
    valid(string(a.text, 4000, !a.deferred) && (a.deferred ? string(a.deferral, 1000, true) : a.deferral === ''))
    valid(CONFIDENCE.includes(a.confidence) && MEMORY.includes(a.memory) && EXPOSURE.includes(a.exposure))
    if (a.form === 'B' || priorExposure(bank, record, x, required)) valid(a.exposure === 'reviewed')
    if (bank.items[i + 1]?.group !== x.group) comparisonLimit = i + 1
    if (i < compared) {
      const mark = q.marks[i]
      valid(isObject(mark) && stamp(mark.at) && string(mark.note))
      const expected = comparison(a, { rating: mark.choice, text: mark.note, changed: mark.changed }, mark.at)
      shape(mark, Object.keys(expected))
      valid(Object.keys(expected).every(key => mark[key] === expected[key]))
    }
  }
  valid(compared >= required && compared <= comparisonLimit)
  const stage = compared === bank.items.length ? 'done' :
    submitted > 0 && submitted === comparisonLimit && compared < submitted ? 'compare' : 'probe'
  valid(run.stage === stage)
  const visible = new Set(bank.items.slice(0, submitted + Number(stage === 'probe')).map(x => x.id))
  for (const [id, value] of Object.entries(q.variants)) valid(visible.has(id) && value === 'B')
  if (stage !== 'done') verifyGroup(bank, run)
}

function validateLesson(catalog, run) {
  const material = lesson(catalog, run.unit)
  const q = run.record, lessonMode = run.mode === 'lesson'
  valid(run.course === material.course && (lessonMode ? own(catalog.lessons, run.unit) : run.mode === 'review'))
  const step = STEPS.indexOf(run.stage), start = lessonMode ? 0 : STEPS.indexOf('check')
  valid(step >= start)
  const keys = ['case', 'seen', 'dueBefore', 'plays', 'hint', 'tutored']
  if (lessonMode && step > STEPS.indexOf('predict')) keys.push('predict')
  if (lessonMode && step > STEPS.indexOf('practice')) keys.push('practice', 'practiceHelp')
  if (step > STEPS.indexOf('check')) {
    keys.push('answer', 'confidence', 'passed', 'answerAt')
    if (!lessonMode) keys.push('primed')
  }
  if (run.finished) keys.push('rating', 'next', 'reason', 'interval', 'note')
  shape(q, keys, ['unscoredClips'])
  valid(integer(q.case) && q.case < material.cases.length && bool(q.seen) && bool(q.hint) && bool(q.tutored))
  valid((lessonMode && q.dueBefore === null) || date(q.dueBefore))
  if (!lessonMode) valid(q.dueBefore <= run.started.slice(0, 10) && !run.studyDays.length)
  const audio = !!material.cases[q.case].audio
  valid(integer(q.plays) && q.plays <= (audio ? 2 : 0))
  if (own(q, 'unscoredClips')) {
    valid(!lessonMode && audio && Array.isArray(q.unscoredClips) && q.unscoredClips.length > 0)
    valid(q.unscoredClips.every(i => integer(i) && material.cases[i]?.audio))
  }
  valid(run.rev === step - start + (q.unscoredClips?.length || 0))
  if (own(q, 'predict')) valid(string(q.predict))
  if (own(q, 'practice')) valid(string(q.practice) && bool(q.practiceHelp))
  if (own(q, 'answer')) {
    valid(string(q.answer, 4000, true) && CONFIDENCE.includes(q.confidence) && stamp(q.answerAt) && bool(q.passed))
    if (audio) valid(q.plays > 0)
    if (!lessonMode) valid(bool(q.primed))
    if (/^i don['’]t recall[. ]*$/i.test(q.answer)) valid(q.passed)
  } else valid(!q.hint)
  if (run.finished) {
    valid(RATINGS.includes(q.rating) && (!q.passed || q.rating === 'again') && string(q.note))
    valid(INTERVALS.includes(q.interval) && date(q.next) &&
      q.next === shift(run.finished.slice(0, 10), q.interval) && string(q.reason, 300, true))
    if (lessonMode || q.rating !== 'met' || q.hint || q.primed) valid(q.interval === 1)
  }
}

function validateRun(catalog, record, run) {
  shape(run, ['id', 'unit', 'course', 'mode', 'rev', 'stage', 'edition', 'started', 'touched', 'finished',
    'seconds', 'draft', 'draftVersion', 'form', 'record', 'studyDays', 'messages'])
  valid(typeof run.id === 'string' && /^[a-f0-9]{20}$/.test(run.id) && run.edition === record.edition)
  valid(integer(run.rev) && stamp(run.started) && stamp(run.touched) && seconds(run.seconds))
  valid(run.stage === 'done' ? stamp(run.finished) && run.finished === run.touched : run.finished === null)
  valid(integer(run.draftVersion) && string(run.draft) && Array.isArray(run.messages))
  validateForm(run)
  for (const m of run.messages) {
    shape(m, ['role', 'medium', 'text', 'stamp'])
    valid(['user', 'assistant'].includes(m.role) && ['voice', 'text'].includes(m.medium) &&
      string(m.text, 12000, true) && stamp(m.stamp))
  }
  unique(run.studyDays)
  valid(run.studyDays.every(date))
  if (run.mode === 'baseline') validateBaseline(catalog, record, run)
  else validateLesson(catalog, run)
}

function validateHistory(catalog, record) {
  unique(record.runs, r => r.id)
  const assessments = record.runs.filter(r => r.mode === 'baseline')
  valid(assessments.length <= 1)
  const active = new Set(), reserved = new Set(), attempts = new Map()
  for (const run of record.runs) {
    validateRun(catalog, record, run)
    if (run.mode === 'baseline') continue
    if (run.course === 'fire') valid(assessments[0]?.finished)
    if (run.finished) attempts.set(run.unit, (attempts.get(run.unit) || 0) + 1)
    else {
      const key = run.mode + '/' + run.unit, task = run.unit + '/' + run.record.case
      valid(!active.has(key) && !reserved.has(task))
      active.add(key)
      reserved.add(task)
    }
  }
  unique(record.cards, c => c.unit)
  const units = new Set()
  for (const c of record.cards) {
    shape(c, ['unit', 'due', 'reason', 'level', 'attempts'])
    lesson(catalog, c.unit)
    valid(date(c.due) && string(c.reason, 300, true) && integer(c.level) && c.level < INTERVALS.length)
    valid(c.attempts === (attempts.get(c.unit) || 0) && c.level <= c.attempts)
    units.add(c.unit)
  }
  for (const run of record.runs) {
    if (run.mode !== 'baseline' && (run.finished || run.mode === 'review')) valid(units.has(run.unit))
    if (run.finished && run.mode === 'lesson' && run.course === 'es' && own(catalog.listening, 'L-' + run.unit)) {
      valid(units.has('L-' + run.unit))
    }
  }
  valid(Array.isArray(record.notes))
  record.notes.forEach((note, i) => {
    shape(note, ['n', 'course', 'kind', 'stamp', 'text'])
    valid(note.n === i + 1 && ['es', 'fire'].includes(note.course) && NOTE_KINDS.includes(note.kind) &&
      stamp(note.stamp) && string(note.text, 1500, true))
  })
  unique(record.activity, item => item.day + '/' + item.course)
  for (const item of record.activity) {
    shape(item, ['day', 'course', 'seconds'])
    valid(date(item.day) && ['es', 'fire'].includes(item.course) && seconds(item.seconds))
  }
}

export function validateRecord(catalog, record) {
  checkEdition(catalog, record)
  try {
    shape(record, ['schema', 'edition', 'installed', 'completed', 'legacyCount', 'prior', 'focus',
      'priority', 'cards', 'runs', 'notes', 'activity'])
    valid(date(record.installed))
    validateSeed(catalog, record)
    validateHistory(catalog, record)
  } catch {
    throw new Error('This study record is incomplete or inconsistent. Keep your current copy.')
  }
  return true
}
