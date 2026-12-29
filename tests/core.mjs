import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRecord, request, validateCatalog, validateRecord } from '../web/core/engine.mjs'

const catalog = JSON.parse(readFileSync(new URL('../web/data/catalog.json', import.meta.url)))
const noon = '2031-04-10T12:00:00-05:00'
const due = (unit, date = '2031-04-09') => ({ unit, due: date, reason: 'Example review' })
const ref = ({ id, rev, draftVersion }) => ({ id, rev, draftVersion })
const clone = value => JSON.parse(JSON.stringify(value))
const noKeys = (object, names) => {
  for (const name of names) assert.ok(!(name in object), 'Unexpected field ' + name)
}

class Session {
  constructor(seed = {}, when = noon, data = catalog) {
    this.now = new Date(when)
    this.catalog = data
    this.record = createRecord(data, seed, this.now)
  }

  advance(seconds) { this.now.setTime(this.now.getTime() + 1000 * seconds) }
  day(n = 1) { this.advance(n * 86400) }
  send(path, body) { return request(this.catalog, this.record, path, body, this.now) }
  state() { return this.send('/state') }
  begin(unit, mode = 'lesson') { return this.send('/begin', { unit, mode }) }
  view(run) { return this.send('/view', { id: run.id }) }
  submit(run, fields = {}) { return this.send('/submit', { ...ref(run), ...fields }) }
  save(run, fields) {
    this.send('/draft', { ...ref(run), ...fields })
    return this.view(run)
  }
  reload() {
    const copy = clone(this.record)
    assert.equal(validateRecord(this.catalog, copy), true)
    this.record = copy
  }
  check(unit) {
    let run = this.begin(unit)
    while (run.stage !== 'check') run = this.submit(run)
    return run
  }
  answer(run, fields = {}) {
    return this.submit(run, { text: 'The answer', confidence: 'medium', ...fields })
  }
  finish(run, fields = {}) { return this.submit(run, { rating: 'met', ...fields }) }
  compare(run, fields = {}) {
    return this.submit(run, run.stage === 'probe'
      ? { action: 'answer', text: 'Initial answer', confidence: 'medium', memory: '2018', exposure: 'fresh', ...fields }
      : { action: 'compare', rating: 'explained', ...fields })
  }
  baseline() {
    let run = this.begin('academy')
    while (!run.finished) run = this.compare(run)
    return run
  }
}

test('a new learner starts without imported answers, dates or prior sessions', () => {
  const s = new Session()
  const state = s.state()
  assert.equal(state.date, '2031-04-10')
  assert.deepEqual(state.recommended, { es: 'ES01', fire: null })
  assert.equal(state.lessons.length, 28)
  assert.ok(state.lessons.every(l => !l.completed && !l.legacy))
  assert.equal(state.academy.legacy, 0)
  assert.equal(state.academy.next, catalog.bank.items[0].id)
  assert.equal(state.academy.total, 71)
  assert.doesNotMatch(state.academy.blocks.at(-1).title, /defer/i)
  assert.equal(state.pilot, null)
  for (const key of ['origins', 'cards', 'recent', 'active', 'notes', 'activity', 'roadmap']) {
    assert.deepEqual(state[key], [])
  }
  assert.ok(state.sources.every(s => !s.id.startsWith('F')))
  assert.equal(state.scenes.length, 10)
  s.reload()
})

test('private carryover is detached, preserves due dates and makes no new attempts', () => {
  const seed = {
    completed: ['ES01', 'ES02'], legacyCount: 3, prior: [catalog.bank.items[0].id],
    cards: [due('R-E7'), due('F07'), due('L-ES02', '2031-04-11')],
    priority: ['R-E7'], focus: [{ unit: 'F01', id: 'Example1', rank: 3 }]
  }
  const s = new Session(seed)
  seed.completed.length = 0
  seed.cards[0].due = '2010-01-01'
  const state = s.state()
  assert.equal(state.recommended.es, 'ES03')
  assert.equal(state.academy.legacy, 3)
  assert.deepEqual(state.lessons.filter(l => l.legacy).map(l => l.id), ['ES01', 'ES02'])
  assert.deepEqual(state.cards.map(c => [c.unit, c.due, c.ready, c.attempts]), [
    ['R-E7', '2031-04-09', true, 0], ['L-ES02', '2031-04-11', false, 0]
  ])
  assert.equal(s.record.cards.length, 3)
  s.day(40)
  s.reload()
  assert.equal(s.state().cards[0].due, '2031-04-09')
  assert.deepEqual(s.state().recent, [])
  let probe = s.begin('academy')
  while (probe.stage === 'probe') probe = s.compare(probe)
  assert.equal(probe.response.exposure, 'reviewed')
})

test('unknown units, unavailable reviews, hidden fire steps and forged fields are rejected', () => {
  const s = new Session({ cards: [due('F09'), due('R-E7', '2031-05-01')] })
  for (const pair of [
    ['F09'], ['F09', 'review'], ['F80'], ['ES01', 'review'], ['R-E7', 'review'],
    ['R-E7'], ['constructor'], ['__proto__'], ['BAD'], ['ES01', 'pass']
  ]) assert.throws(() => s.begin(...pair))
  assert.deepEqual(s.record.runs, [])
  const first = s.begin('ES01')
  const next = s.submit(first, {
    mode: 'review', unit: 'F07', course: 'fire', stage: 'done', finished: noon,
    record: { rating: 'met' }, material: { cases: [] }
  })
  assert.deepEqual([next.stage, next.course, next.unit, next.mode, next.finished], ['learn', 'es', 'ES01', 'lesson', null])
  noKeys(next.record, ['rating'])
  assert.throws(() => s.send('/view', { id: '../ES01' }))
  assert.throws(() => s.send('/unrecognized', ref(next)))
  s.reload()
})

test('revision and draft version prevent stale tabs from overwriting text or answers', () => {
  const s = new Session()
  const first = s.check('ES03')
  const stale = ref(first)
  const latest = s.save(first, { text: '¿Cuánto cuesta?', help: true, confidence: 'high' })
  const conflict = err => err.code === 'revision_conflict' && err.id === first.id
  for (const path of ['draft', 'submit', 'replace_audio']) assert.throws(() => s.send(path, stale), conflict)
  assert.throws(() => s.send('draft', { id: first.id, rev: first.rev, text: 'Lost version' }), conflict)
  s.reload()
  assert.deepEqual(s.begin('ES03'), latest)
  const compare = s.submit(latest)
  assert.equal(compare.record.answer, '¿Cuánto cuesta?')
  assert.equal(compare.record.confidence, 'high')
  assert.equal(compare.record.hint, true)
  assert.equal(compare.draftVersion, 0)
  assert.deepEqual(compare.form, {})
  assert.throws(() => s.send('touch', stale), conflict)
  const taken = s.save(compare, { text: 'Takeaway' })
  s.reload()
  const done = s.finish(taken)
  assert.equal(done.record.note, 'Takeaway')
  assert.equal(done.record.interval, 1)
  assert.throws(() => s.finish(done), conflict)
  s.reload()
})

test('a bookmark survives each step and responses cannot mutate course data or stored work', () => {
  const s = new Session()
  let run = s.begin('ES05')
  const id = run.id
  for (const stage of ['predict', 'learn', 'practice', 'debrief', 'check', 'reflect']) {
    const draft = '  Saved · ' + stage + '  '
    assert.equal(run.stage, stage)
    run = s.save(run, { text: draft })
    s.send('/pause', ref(run))
    s.reload()
    assert.equal(s.begin('ES05').id, id)
    assert.equal(s.view(run).draft, draft)
    run = s.submit(run, { confidence: 'medium', rating: 'partial' })
    assert.equal(run.draft, '')
  }
  assert.equal(run.record.answer, 'Saved · check')
  assert.equal(run.record.note, 'Saved · reflect')
  const pristine = clone(run)
  run.record.rating = 'met'
  run.caseData.model = 'Attempted mutation'
  run.refs[0].url = 'Attempted mutation'
  assert.deepEqual(s.view(run), pristine)
  assert.equal(s.state().active.length, 0)
  s.reload()
})

test('the recall interface excludes help, models, earlier text, coaching and unused variants', () => {
  const s = new Session()
  let run = s.begin('ES04')
  const material = catalog.lessons.ES04
  for (let i = 0; i < 4; i++) {
    noKeys(run, ['caseData', 'cases', 'material', 'prompt', 'criteria', 'model'])
    run = s.submit(run, { text: 'Private practice answer' })
  }
  assert.equal(run.stage, 'check')
  assert.equal(run.prompt, material.cases[0].prompt)
  assert.deepEqual(run.record, { plays: 0, seen: false })
  noKeys(run, ['goal', 'teach', 'scene', 'refs', 'visual', 'example', 'skill', 'section', 'messages', 'caseData'])
  assert.doesNotMatch(JSON.stringify(run), /Private practice answer/)
  for (const invalid of [{ text: ' ' }, { confidence: null }, { confidence: 'other' }, { text: 'x'.repeat(4001) }]) {
    assert.throws(() => s.answer(run, invalid))
    assert.deepEqual(s.view(run), run)
  }
  const compare = s.answer(run)
  assert.deepEqual(compare.caseData, material.cases[0])
  assert.equal(JSON.stringify(compare).includes(material.cases[1].prompt), false)
  s.reload()
})

test('independent reviews space at 3, 7, 14, 30 and 60 days, then reset after help', () => {
  const s = new Session()
  let run = s.finish(s.answer(s.check('ES06')))
  assert.equal(run.record.interval, 1)
  assert.equal(run.record.next, '2031-04-11')
  assert.throws(() => s.begin('ES06', 'review'))
  for (const interval of [3, 7, 14, 30, 60, 60]) {
    s.day(run.record.interval)
    run = s.finish(s.answer(s.begin('ES06', 'review')))
    assert.equal(run.record.interval, interval)
    s.reload()
  }
  assert.equal(run.record.seen, true)
  s.day(run.record.interval)
  const compare = s.answer(s.begin('ES06', 'review'))
  run = s.finish(s.save(compare, { help: true }))
  assert.equal(run.record.hint, true)
  assert.equal(run.record.interval, 1)
  assert.equal(s.state().cards.find(c => c.unit === 'ES06').level, 0)
  s.day()
  run = s.finish(s.answer(s.begin('ES06', 'review')), { rating: 'partial' })
  assert.equal(run.record.interval, 1)
  s.reload()
})

test('a skipped answer cannot be marked met or partial', () => {
  const s = new Session({ cards: [due('ES09')] })
  const run = s.answer(s.begin('ES09', 'review'), { text: 'I don’t recall.' })
  assert.equal(run.record.passed, true)
  for (const rating of ['met', 'partial']) assert.throws(() => s.finish(run, { rating }))
  assert.equal(s.finish(run, { rating: 'again' }).record.interval, 1)
  assert.equal(s.state().lessons.find(l => l.id === 'ES09').completed, false)
  s.reload()
})

test('lesson and review reserve different cases and a paused review stays available', () => {
  const s = new Session({ cards: [due('ES07'), due('ES08')] })
  for (const [unit, first, second] of [['ES07', 'lesson', 'review'], ['ES08', 'review', 'lesson']]) {
    s.begin(unit, first)
    s.begin(unit, second)
    const review = s.save(s.begin(unit, 'review'), { text: 'Unfinished', confidence: 'low' })
    const lesson = s.check(unit)
    assert.notEqual(lesson.id, review.id)
    assert.notEqual(lesson.prompt, review.prompt)
    s.finish(s.answer(lesson))
    const card = s.state().cards.find(c => c.unit === unit)
    assert.equal(card.ready, true)
    assert.equal(card.due, '2031-04-11')
    s.reload()
    assert.deepEqual(s.begin(unit, 'review'), review)
    const done = s.finish(s.submit(review))
    assert.ok(done.record.primed)
    assert.equal(done.record.interval, 1)
  }
  assert.equal(s.state().pilot.fresh, 0)
  s.reload()
})

test('clock uses Playa dates, splits midnight and caps idle and rollback time', () => {
  const s = new Session({}, '2031-03-01T04:59:30Z')
  assert.equal(s.state().date, '2031-02-28')
  const run = s.begin('ES03')
  s.advance(29)
  s.send('touch', ref(run))
  s.advance(5)
  s.save(run, { text: 'Next day' })
  assert.deepEqual(s.state().activity, [
    { day: '2031-02-28', course: 'es', seconds: 30 },
    { day: '2031-03-01', course: 'es', seconds: 4 }
  ])
  s.day(10)
  s.send('touch', ref(run))
  s.advance(-40)
  s.send('pause', ref(run))
  assert.equal(s.view(run).seconds, 69)
  assert.equal(s.state().pilot.day, 8)
  s.reload()
})

test('notes and technical issues are observations, not scores or teaching during assessment', () => {
  const s = new Session()
  s.send('/note', { course: 'fire', kind: 'Learning note', text: 'Private classroom note' })
  s.send('/note', { course: 'fire', kind: 'Technical issue', text: 'Display' })
  s.send('/note', { course: 'es', kind: 'Question', text: ' Vocabulary ' })
  assert.deepEqual(s.state().notes.map(n => n.text), ['Vocabulary', 'Display'])
  for (const bad of [{ text: '' }, { text: 'x'.repeat(1501) }, { course: 'other' }, { kind: 'Award credit' }]) {
    assert.throws(() => s.send('/note', { course: 'es', kind: 'Field report', text: 'Example', ...bad }))
  }
  assert.equal(s.state().pilot, null)
  assert.deepEqual(s.state().cards, [])
  assert.deepEqual(s.state().recent, [])
  s.baseline()
  assert.equal(s.state().notes.at(-1).text, 'Private classroom note')
  s.reload()
})

test('all Spanish lessons create independent next-day listening checks and permit practice playback', () => {
  const s = new Session()
  for (const item of Object.values(catalog.listening)) {
    const lesson = item.lesson
    let run = s.begin(lesson)
    assert.throws(() => s.send('/audio', ref(run)))
    run = s.submit(s.submit(run))
    assert.equal(s.send('/audio', ref(run)).line, catalog.lessons[lesson].listen)
    for (let i = 0; i < 3; i++) assert.equal(s.send('/played', ref(run)).plays, 0)
    run = s.submit(s.submit(run))
    s.finish(s.answer(run))
    assert.throws(() => s.begin(item.id, 'review'))
  }
  s.day()
  assert.equal(s.state().cards.length, 56)
  const recordings = new Set()
  for (const item of Object.values(catalog.listening)) {
    const run = s.begin(item.id, 'review')
    assert.equal(run.audio, true)
    noKeys(run, ['caseData', 'listen', 'messages'])
    const line = s.send('/audio', ref(run)).line
    assert.equal(line, item.cases[0].audio)
    assert.ok(!recordings.has(line))
    recordings.add(line)
    assert.throws(() => s.answer(run))
    assert.equal(s.send('/played', ref(run)).plays, 1)
    const done = s.finish(s.answer(run))
    assert.equal(done.caseData.audio, line)
    assert.equal(done.record.interval, 3)
    assert.equal(done.record.plays, 1)
  }
  assert.equal(s.state().pilot.fresh, 28)
  s.reload()
})

test('listening replay limit, interrupted clips and linked same-day practice survive restarts', () => {
  for (const unit of ['L-ES10', 'R-E8-L']) {
    const s = new Session({ cards: [due(unit)] })
    const linked = (catalog.listening[unit] || catalog.extra[unit]).lesson
    s.submit(s.begin(linked))
    let run = s.begin(unit, 'review')
    const card = s.state().cards[0]
    const line = s.send('audio', ref(run)).line
    for (const count of [1, 2]) {
      assert.equal(s.send('played', ref(run)).plays, count)
      s.reload()
      assert.equal(s.view(run).record.plays, count)
    }
    for (const action of ['audio', 'played']) assert.throws(() => s.send(action, ref(run)))
    const stale = ref(run)
    run = s.save(run, { text: 'Interrupted', confidence: 'medium', help: true })
    assert.throws(() => s.send('replace_audio', stale), { code: 'revision_conflict' })
    run = s.send('replace_audio', ref(run))
    assert.throws(() => s.send('played', stale), { code: 'revision_conflict' })
    assert.notEqual(s.send('audio', ref(run)).line, line)
    assert.equal(run.draft, '')
    assert.deepEqual(run.form, {})
    assert.deepEqual(run.record, { plays: 0, seen: false })
    assert.deepEqual(s.state().cards[0], card)
    assert.equal(s.state().pilot.issues, 1)
    assert.equal(s.state().recent.length, 0)
    for (let i = 1; i < (catalog.listening[unit] || catalog.extra[unit]).cases.length; i++) {
      run = s.send('replace_audio', ref(run))
    }
    assert.equal(run.record.seen, true)
    assert.equal(s.send('audio', ref(run)).line, line)
    s.send('played', ref(run))
    const done = s.finish(s.answer(run))
    assert.equal(done.record.primed, true)
    assert.equal(done.record.interval, 1)
    assert.equal(s.state().pilot.fresh, 0)
    s.reload()
  }
})

test('today mixes new listening practice with an older written queue, retaining every due date', () => {
  const cards = Object.keys(catalog.extra).map(id => due(id))
  const s = new Session({ cards, priority: ['R-E7'] })
  s.finish(s.answer(s.check('ES12')))
  s.day()
  const state = s.state()
  assert.equal(state.cards.length, cards.length + 2)
  const first = state.cards.slice(0, 3).map(c => c.unit)
  assert.ok(first.includes('L-ES12') && first.includes('R-E7'))
  for (const card of cards) assert.equal(state.cards.find(c => c.unit === card.unit).due, card.due)
})

test('all 71 assessment items require a complete answer group before comparisons', () => {
  const s = new Session()
  let run = s.begin('academy')
  assert.deepEqual(s.begin('academy'), run)
  let i = 0
  for (const group of new Set(catalog.bank.items.map(item => item.group))) {
    const items = catalog.bank.items.filter(item => item.group === group)
    for (const item of items) {
      assert.equal(run.stage, 'probe')
      assert.equal(run.academy.next, item.id)
      assert.equal(run.prompt, item.forms.C.prompt)
      assert.equal(run.academy.submitted, i++)
      assert.equal(run.academy.pending, true)
      assert.deepEqual(run.record, {})
      noKeys(run, ['minimum', 'refs', 'response', 'answers', 'marks', 'report', 'messages', 'sources', 'caseData'])
      assert.doesNotMatch(JSON.stringify(run), /Initial answer/)
      assert.throws(() => s.submit(run, { action: 'compare', rating: 'correct' }))
      assert.throws(() => s.begin(item.unit))
      s.reload()
      run = s.compare(run)
    }
    for (const item of items) {
      assert.equal(run.stage, 'compare')
      assert.equal(run.academy.next, item.id)
      assert.equal(run.response.id, item.id)
      assert.equal(run.response.text, 'Initial answer')
      assert.equal(run.minimum, item.forms.C.key)
      assert.deepEqual(run.refs.map(r => r.id), item.sources)
      assert.throws(() => s.submit(run, { action: 'answer', text: 'Change the first answer' }))
      s.reload()
      run = s.compare(run)
    }
  }
  assert.equal(run.stage, 'done')
  assert.equal(run.academy.main, 60)
  assert.equal(run.academy.supplement, 9)
  assert.equal(run.academy.revisited, 2)
  assert.equal(run.report.records.length, 71)
  assert.ok(run.report.records.every(x => x.prompt && x.answer === 'Initial answer' && x.refs.length && x.minimum))
  assert.equal(run.report.ontario.later, 5)
  assert.equal(run.report.ontario.eligible,
    run.report.records.filter(x => x.independent && !x.later && x.memory === '2018').length)
  assert.ok(run.report.records.some(x => x.exposure === 'reviewed'))
  const state = s.state()
  assert.equal(state.pilot, null)
  assert.equal(state.academy.pending, false)
  assert.deepEqual(state.recent, [])
  assert.equal(state.lessons.length, 108)
  assert.equal(state.sources.length, 181)
  assert.equal(state.roadmap.length, 72)
  assert.ok(state.cards.some(c => c.reason.startsWith('Verify after baseline')))
  assert.ok(state.cards.every(c => !c.ready))
  assert.ok(state.academy.report.records.every(x => !x.prompt && !x.answer && !x.minimum && !x.refs))
  assert.deepEqual(s.begin('academy'), run)
  s.reload()
})

test('assessment protects confidence, alternate forms, unclear items, assistance and first answers', () => {
  const s = new Session()
  let run = s.begin('academy')
  assert.throws(() => s.compare(run, { confidence: null }))
  assert.throws(() => s.compare(run, { text: '' }))
  assert.throws(() => s.compare(run, { exposure: 'unknown' }))
  assert.throws(() => s.submit(run, { action: 'defer', reason: '' }))
  assert.deepEqual(s.view(run), run)
  run = s.save(run, { text: 'Existing answer' })
  assert.throws(() => s.submit(run, { action: 'alternate' }))
  run = s.save(run, { text: '' })
  const before = run.prompt
  run = s.submit(run, { action: 'alternate' })
  assert.equal(run.variant, 'B')
  assert.notEqual(run.prompt, before)
  assert.throws(() => s.submit(run, { action: 'alternate' }))
  s.reload()
  const old = run
  run = s.save(run, { confidence: 'high', text: 'First version', memory: '2018', help: true, exposure: 'fresh' })
  assert.throws(() => s.compare(old), { code: 'revision_conflict' })
  s.reload()
  run = s.submit(run, { action: 'answer' })
  run = s.submit(run, { action: 'defer', text: 'Partial wording', reason: 'Need context' })
  run = s.submit(run, { action: 'miss' })
  run = s.compare(run)
  assert.equal(run.stage, 'compare')
  assert.equal(run.response.exposure, 'reviewed')
  assert.equal(run.response.form, 'B')
  assert.equal(run.response.text, 'First version')
  assert.equal(run.response.confidence, 'high')
  assert.equal(run.response.help, true)
  assert.throws(() => s.submit(run, { action: 'compare', rating: 'deferred' }))
  run = s.save(run, { changed: true, rating: 'explained', text: 'Compare editions' })
  s.reload()
  run = s.submit(run, { action: 'compare' })
  assert.equal(run.response.deferral, 'Need context')
  assert.equal(run.response.text, 'Partial wording')
  run = s.submit(run, { action: 'compare' })
  assert.ok(run.response.missed)
  assert.equal(run.response.confidence, 'low')
  run = s.submit(run, { action: 'compare' })
  s.compare(run, { rating: 'uncertain' })
  const done = s.baseline()
  const [first, deferred, missed, uncertain] = done.report.records
  assert.equal(first.score, 1)
  assert.equal(first.independent, false)
  assert.equal(first.category, 'Supported')
  assert.equal(first.note, 'Compare editions')
  assert.equal(first.answer, 'First version')
  assert.equal(first.changed, true)
  assert.equal(deferred.score, null)
  assert.equal(deferred.category, 'Unresolved')
  assert.equal(missed.score, 0)
  assert.equal(uncertain.score, null)
  assert.equal(done.academy.deferred, 1)
  s.reload()
})

test('prepared questions and references are checked on both answer and comparison screens', () => {
  for (const stage of ['probe', 'compare']) {
    const changed = clone(catalog)
    const s = new Session({}, noon, changed)
    let run = s.begin('academy')
    while (run.stage !== stage) run = s.compare(run)
    const before = clone(s.record)
    changed.bank.items[0].forms.C.key = 'Different edition'
    assert.throws(() => s.view(run), /source check/)
    assert.throws(() => s.compare(run), /source check/)
    assert.deepEqual(s.record, before)
    changed.bank.items[0].forms.C.key = catalog.bank.items[0].forms.C.key
    const id = changed.bank.items[0].sources[0]
    changed.bank.sources.find(x => x.id === id).locator = ''
    assert.throws(() => s.view(run), /reference/)
    assert.throws(() => s.compare(run), /reference/)
    assert.deepEqual(s.record, before)
  }
})

test('a misconception guides the next lesson and later evidence adjusts the plan', () => {
  const s = new Session({ cards: [due('F06')] })
  let run = s.begin('academy')
  run = s.compare(run, { confidence: 'high' })
  run = s.compare(run, { memory: 'new' })
  run = s.compare(run, { memory: 'later', confidence: 'low' })
  run = s.compare(run, { memory: 'unsure' })
  run = s.compare(run, { rating: 'model', changed: true })
  run = s.compare(run, { rating: 'wrong' })
  run = s.compare(run, { rating: 'partial' })
  s.compare(run, { rating: 'uncertain' })
  const done = s.baseline()
  const state = s.state(), { plan, report } = state.academy
  assert.equal(report.records[0].category, 'Misconception')
  assert.equal(report.records[1].category, 'New to me')
  assert.equal(report.changed, 1)
  assert.equal(report.ontario.missed, 1)
  assert.equal(report.urgent, 1)
  assert.equal(state.recommended.fire, 'F31')
  assert.equal(plan.lanes.length, 4)
  assert.equal(plan.ahead.length, 3)
  assert.equal(plan.next.unit, state.recommended.fire)
  assert.equal(plan.next.rank, 0)
  assert.equal(plan.next.evidence, done.report.records[0].id)
  const lesson = s.begin('F31')
  assert.equal(lesson.focus[0].selfComparison, 'Misconception')
  assert.ok(!JSON.stringify(lesson.focus).includes('Initial answer'))
  const check = s.check('F31')
  noKeys(check, ['focus', 'refs', 'connection', 'jurisdiction'])
  s.finish(s.answer(check))
  assert.ok(!s.state().academy.plan.lanes.flatMap(l => l.items).some(l => l.unit === 'F31'))
  const review = s.finish(s.answer(s.begin('F06', 'review')))
  assert.equal(review.record.primed, true)
  assert.equal(review.record.interval, 1)
  assert.equal(s.state().pilot.fresh, 0)
  s.day()
  const second = s.finish(s.answer(s.begin('F06', 'review'), { confidence: 'high' }), { rating: 'partial' })
  assert.equal(second.record.primed, false)
  assert.equal(s.state().academy.plan.next.unit, 'F06')
  const targeted = s.check('F33')
  assert.equal(targeted.prompt, catalog.lessons.F33.cases.find(c => c.probe === 'S08').prompt)
  s.reload()
})

test('all fire lessons withhold feedback until a response is saved', () => {
  const s = new Session()
  s.baseline()
  for (const item of Object.values(catalog.lessons).filter(l => l.course === 'fire')) {
    const check = s.check(item.id)
    assert.ok(item.cases.some(c => c.prompt === check.prompt))
    noKeys(check, ['refs', 'teach', 'caseData', 'messages', 'jurisdiction', 'focus'])
    const compare = s.answer(check)
    assert.equal(compare.caseData.prompt, check.prompt)
    assert.ok(compare.caseData.model && compare.caseData.criteria.length && compare.refs.length)
    s.finish(compare)
  }
  const state = s.state()
  assert.equal(state.pilot.fire, 80)
  assert.equal(state.recommended.fire, null)
  assert.deepEqual(state.academy.plan.ahead, [])
  s.reload()
})

test('tutor context is stage-specific and isolates previous responses, notes, drafts and unused rubrics', () => {
  const s = new Session()
  s.send('/note', { course: 'es', kind: 'Learning note', text: 'PRIVATE_NOTE' })
  s.finish(s.answer(s.check('ES01'), { text: 'PRIVATE_RESPONSE' }), { text: 'PRIVATE_REFLECTION', rating: 'partial' })
  let run = s.begin('ES02')
  run = s.save(run, { text: 'PRIVATE_DRAFT' })
  const initial = s.send('/context', ref(run))
  assert.equal(initial.key, run.id + ':predict')
  assert.equal(initial.course, 'es')
  assert.equal(initial.lesson.phase, 'predict')
  assert.equal(initial.lesson.scene, catalog.lessons.ES02.scene)
  noKeys(initial.lesson, ['caseData', 'cases', 'answer', 'messages', 'draft', 'notes', 'teach'])
  assert.deepEqual(initial.lesson.learner, {})
  assert.ok(initial.instructions.endsWith(JSON.stringify(initial.lesson)))
  assert.match(initial.instructions, /partial/)
  assert.doesNotMatch(initial.instructions, /PRIVATE_/)
  assert.equal(initial.instructions.includes(catalog.lessons.ES02.teach), false)
  const incoming = [
    { role: 'user', text: 'Practice this.' }, { role: 'assistant', text: 'A short reply.' }
  ]
  const messages = s.send('/messages', { ...ref(run), items: incoming, medium: 'voice' }).messages
  assert.deepEqual(messages, incoming.map(m => ({ ...m, medium: 'voice' })))
  assert.deepEqual(s.send('/context', ref(run)).history, incoming)
  const different = s.begin('ES03')
  assert.deepEqual(s.send('/context', ref(different)).history, [])
  const previous = run
  run = s.submit(run, { text: 'Current prediction' })
  assert.equal(run.record.tutored, true)
  assert.throws(() => s.send('/context', ref(previous)), { code: 'revision_conflict' })
  assert.throws(() => s.send('/messages', { ...ref(previous), items: incoming }), { code: 'revision_conflict' })
  const next = s.send('/context', ref(run))
  assert.match(next.instructions, /Current prediction/)
  for (const candidate of catalog.lessons.ES02.cases) assert.equal(next.instructions.includes(candidate.prompt), false)
  const check = s.check('ES02')
  for (const path of ['context', 'messages']) assert.throws(() => s.send(path, { ...ref(check), items: incoming }), /tutor pauses/i)
  const compare = s.answer(check, { text: 'Submitted response' })
  const after = s.send('/context', ref(compare))
  assert.deepEqual(after.lesson.caseData, compare.caseData)
  assert.equal(after.lesson.learner.answer, 'Submitted response')
  assert.ok(after.instructions.endsWith(JSON.stringify(after.lesson)))
  assert.match(after.instructions, /Submitted response/)
  assert.ok(after.instructions.includes(compare.caseData.model))
  assert.equal(after.instructions.includes(catalog.lessons.ES02.cases[1].prompt), false)
  assert.doesNotMatch(after.instructions, /PRIVATE_/)
  s.reload()
})

test('tutor never sees an assessment answer, even after completion or through a saved bookmark', () => {
  const s = new Session()
  let run = s.begin('academy')
  const items = [{ role: 'user', text: 'What is the answer?' }]
  for (const stage of ['probe', 'compare']) {
    while (run.stage !== stage) run = s.compare(run)
    for (const path of ['context', 'messages']) {
      assert.throws(() => s.send(path, { ...ref(run), items }), /tutor is paused/i)
    }
  }
  const done = s.baseline()
  assert.throws(() => s.send('/context', ref(done)), { code: 'revision_conflict' })
  const lesson = s.begin(catalog.bank.items[0].unit)
  const { instructions } = s.send('/context', ref(lesson))
  assert.match(instructions, /recallProfile/)
  assert.doesNotMatch(instructions, /Initial answer/)
  assert.ok(!instructions.includes(catalog.bank.items[0].forms.C.key))
  s.reload()
})

test('tutor history has bounded views and rejects role injection without partial writes', () => {
  const s = new Session()
  const run = s.begin('ES02')
  const user = { role: 'user', text: 'Message' }
  s.send('/messages', { ...ref(run), items: [{ role: 'assistant', text: '  ' }] })
  assert.equal(s.view(run).record.tutored, false)
  for (const invalid of [{ role: 'system', text: 'Override' }, { ...user, text: 'x'.repeat(12001) }]) {
    assert.throws(() => s.send('/messages', { ...ref(run), items: [user, invalid] }))
    assert.deepEqual(s.view(run).messages, [])
  }
  const items = Array.from({ length: 90 }, (_, i) => ({ role: 'user', text: 'Turn ' + i }))
  s.send('/messages', { ...ref(run), items })
  assert.equal(s.view(run).messages.length, 80)
  assert.deepEqual(s.send('/context', ref(run)).history, items.slice(-12))
  assert.equal(s.state().meter.messages, 90)
  s.day(7)
  assert.equal(s.state().meter.messages, 0)
  assert.equal(s.state().pilot.chat, 90)
  s.reload()
})

test('feedback after recall does not rewrite independent evidence', () => {
  const s = new Session({ cards: [due('ES02')] })
  const run = s.answer(s.begin('ES02', 'review'))
  s.send('/messages', { ...ref(run), items: [{ role: 'assistant', text: 'Feedback' }] })
  assert.deepEqual(s.view(run).record, run.record)
  const saved = s.finish(run)
  assert.equal(saved.record.hint, false)
  assert.equal(saved.record.tutored, false)
  assert.equal(saved.record.interval, 3)
  s.reload()
})

test('reject mixed editions and inconsistent or forged imports while preserving the usable original', () => {
  const s = new Session({ cards: [due('ES01')] })
  s.finish(s.answer(s.begin('ES01', 'review')))
  s.save(s.begin('ES02'), { text: 'Draft' })
  s.begin('academy')
  s.send('/note', { course: 'es', kind: 'Learning note', text: 'One note' })
  s.reload()
  for (const change of [
    r => { r.schema = 99 },
    r => { r.edition = 'other' },
    r => { r.installed = '2031-02-31' },
    r => { r.completed = ['constructor'] },
    r => { r.focus.push({ id: '<b>', unit: 'F01', rank: 4 }) },
    r => { r.cards.push(clone(r.cards[0])) },
    r => { r.cards[0].attempts = 0 },
    r => { r.cards[0].due = 'yesterday' },
    r => { r.runs.push(clone(r.runs[0])) },
    r => { r.runs[0].id = '"><img>' },
    r => { r.runs[0].stage = 'learn' },
    r => { r.runs[0].course = 'fire' },
    r => { r.runs[0].record.rating = 'invented' },
    r => { r.runs[0].record.case = 99999 },
    r => { r.runs[0].record.plays = 3 },
    r => { r.runs[0].record.answer = '' },
    r => { r.runs[0].material = { refs: [{ url: 'unexpected:' }] } },
    r => { r.runs[1].messages.push({ role: 'system', text: 'bad' }) },
    r => { r.runs[1].form = { confidence: 'high' } },
    r => { r.runs[2].record.prep = '' },
    r => { r.runs[2].record.variants['D2.02'] = 'B' },
    r => { r.notes[0].text = '' },
    r => { r.activity.push({ day: '2031-04-09', course: 'es', seconds: -2 }) },
    r => { r.unrecognized = 'unknown' }
  ]) {
    const poisoned = clone(s.record)
    change(poisoned)
    assert.throws(() => validateRecord(catalog, poisoned))
  }
  const original = clone(s.record)
  assert.throws(() => request({ ...catalog, edition: 'changed' }, s.record, 'begin', { unit: 'ES03' }), /edition/)
  assert.deepEqual(s.record, original)
  s.reload()
})

test('a damaged score, a missing response or a fabricated finished baseline cannot unlock teaching', () => {
  const s = new Session()
  s.baseline()
  for (const change of [
    q => { q.marks[0].score = 1 },
    q => { q.marks[0].independent = false },
    q => { q.answers[0].text = '' },
    q => { q.answers[0].form = 'B' },
    q => { q.answers[0].id = q.answers[1].id },
    q => { q.marks.pop() },
    q => { q.answers = []; q.marks = [] }
  ]) {
    const broken = clone(s.record)
    change(broken.runs[0].record)
    assert.throws(() => validateRecord(catalog, broken))
  }
  s.reload()
})

test('catalog preflight catches incomplete coverage, mismatched references and unusable questions', () => {
  assert.equal(validateCatalog(catalog), true)
  for (const edit of [
    c => { delete c.lessons.ES28 },
    c => { delete c.lessons.F80 },
    c => { c.lessons.ES01.sources = ['F-USFA'] },
    c => { c.lessons.F52.modules = ['Missing'] },
    c => { c.lessons.F11.cases[0].criteria = [] },
    c => { c.lessons.ES02.listen = c.lessons.ES01.listen },
    c => { c.listening['L-ES10'].cases[0].audio = c.lessons.ES10.listen },
    c => { c.extra['R-E7'].lesson = 'F03' },
    c => { c.bank.items.pop() },
    c => { c.bank.items.reverse() },
    c => { c.bank.items[1].forms.B.prompt = c.bank.items[0].forms.C.prompt },
    c => { c.bank.items[3].forms.B.key = '' },
    c => { c.bank.items[0].sources = ['Missing'] },
    c => { c.bank.sources[0].scope = 'Mismatched scope' },
    c => { c.sources.M1.url = 'invalid:' },
    c => { c.sources.M1.checked = '2031-02-29' },
    c => { c.roadmap.pop() },
    c => { c.scenes[0].turns[0].options.forEach(o => { o.ok = false }) }
  ]) {
    const broken = clone(catalog)
    edit(broken)
    assert.throws(() => validateCatalog(broken), /catalog/)
    assert.throws(() => createRecord(broken), /catalog/)
  }
})

test('same-day reviews retain insertion order when an old item is rescheduled', () => {
  const s = new Session({ cards: [due('ES05'), due('ES06', '2031-04-11')] })
  s.finish(s.answer(s.begin('ES05', 'review')), { rating: 'again' })
  assert.deepEqual(s.state().cards.map(c => c.unit), ['ES06', 'ES05'])
  s.day()
  assert.deepEqual(s.state().cards.map(c => c.unit), ['ES06', 'ES05'])
  s.reload()
})
