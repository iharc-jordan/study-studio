// The fire assessment is an alternating sequence of answer groups and
// comparisons. A comparison may only read a group that has been submitted.
import { CONFIDENCE, advance, card, ensure, newRun, own, shift, text, viewHeader } from './common.mjs'

const BLOCKS = {
  D2: 'Construction and fire development',
  D3: 'Personal protection and communications',
  D4: 'Equipment',
  D5: 'Operations and incident records',
  D6: 'Water and specialist topics',
  D7: 'Integration',
  S: 'Coverage check',
  R: 'Additional examples'
}
const TRACKS = {
  refresh: 'Ontario refresher', updates: 'Since 2018',
  expansion: 'Go further', mexico: 'Mexico and Playa'
}
const LATER = {
  'D6.04': '2022 Ontario regulation', 'D6.05': '2024 ERG',
  'D6.06': '2024 ERG', 'D6.09': '2025 FireSmart guide', S08: '2022 Ontario regulation'
}
const RELATED = { 'D5.09': ['F04'], 'D5.10': ['F38'], 'D6.04': ['F43', 'F01'] }
const POINTS = { wrong: 0, model: 0, partial: 2, correct: 3, explained: 4, uncertain: null }
export const MEMORY = ['2018', 'later', 'new', 'unsure']
export const EXPOSURE = ['fresh', 'reviewed', 'unsure']
export const CHOICES = Object.keys(POINTS)
export const baseline = record => record.runs.find(r => r.mode === 'baseline')
const subjects = item => RELATED[item.id] || [item.module]
const blockOf = item => item.group.split('-')[0]
const index = run => run.stage === 'probe' ? run.record.answers.length : run.record.marks.length

export function validateBank(catalog) {
  const { items, sources } = catalog.bank
  const prompts = new Set(), groups = new Set()
  const numbered = (prefix, n) => Array.from({ length: n }, (_, i) => prefix + String(i + 1).padStart(2, '0'))
  const order = [
    ...[2, 3, 4, 5, 6, 7].flatMap(n => numbered('D' + n + '.', 10)),
    ...numbered('S', 9), 'D1.08', 'D1.09'
  ]
  ensure(items.length === order.length, 'Incomplete assessment.')
  const objectives = new Set(catalog.roadmap.flatMap(module => module.objectives.map(o => o.id)))
  let lastGroup
  for (const [i, item] of items.entries()) {
    const expectedBlock = i < 60 ? order[i].slice(0, 2) : i < 69 ? 'S' : 'R'
    ensure(item.id === order[i] && blockOf(item) === expectedBlock, 'Check the assessment order.')
    if (item.group !== lastGroup) {
      ensure(!groups.has(item.group), 'Assessment groups must be consecutive.')
      groups.add(item.group)
      lastGroup = item.group
    }
    ensure(catalog.lessons[item.unit]?.course === 'fire' && item.overlap && objectives.has(item.objective) &&
      subjects(item).every(id => catalog.roadmap.some(m => m.id === id)) && item.sources.length &&
      item.sources.every(id => sources.some(ref => ref.id === id)), 'Missing assessment route.')
    references(catalog.bank, item)
    for (const letter of ['C', 'B']) {
      const form = item.forms[letter]
      ensure(form.prompt && form.key && !prompts.has(form.prompt), 'Incomplete or repeated assessment prompt.')
      prompts.add(form.prompt)
    }
  }
}

function references(bank, item) {
  return item.sources.map(id => {
    const ref = bank.sources.find(s => s.id === id)
    ensure(ref?.locator && ref.revision && ref.checked && ref.code && ref.url?.startsWith('https://'),
      'The reference for this comparison is unavailable.')
    return ref
  })
}

// Non-security checksum for catching accidental edits to a prepared set.
// The record stores neither a copy of the key nor imported source URLs.
function fingerprint(value) {
  const s = JSON.stringify(value)
  let hash = 2166136261
  for (let i = 0; i < s.length; i++) hash = Math.imul(hash ^ s.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function receipt(bank, run) {
  const group = bank.items[index(run)].group
  const forms = bank.items.filter(x => x.group === group).map(item => {
    const letter = run.record.variants[item.id] || 'C'
    const selected = item.forms[letter]
    ensure(selected?.prompt && selected.key, 'The comparison is unavailable.')
    const refs = references(bank, item).map(r => [r.id, r.code, r.revision, r.title, r.url, r.locator, r.checked, r.scope])
    return [item.id, item.unit, item.objective, letter, selected.prompt, selected.key, refs]
  })
  return fingerprint([bank.edition, group, forms])
}

export function verifyGroup(bank, run) {
  ensure(run.record.prep === receipt(bank, run), 'The source check for this set needs review. Your answers are saved.')
}

export function startBaseline(catalog, record, stamp) {
  const existing = baseline(record)
  if (existing) return existing
  const run = newRun(catalog, 'academy', 'fire', 'baseline', 'probe', stamp)
  run.record = { answers: [], marks: [], variants: {} }
  run.record.prep = receipt(catalog.bank, run)
  record.runs.push(run)
  return run
}

export function status(bank, record, run = baseline(record)) {
  const { answers, marks } = run?.record || { answers: [], marks: [] }
  const blocks = Object.entries(BLOCKS).map(([id, title]) => ({
    id, title: id === 'R' && record.legacyCount ? 'Earlier deferrals' : title,
    size: bank.items.filter(item => blockOf(item) === id).length
  })).filter(b => b.size)
  const submitted = answers.length
  const summary = {
    id: run?.id || null, pending: !run?.finished, stage: run?.stage || 'probe',
    submitted, compared: marks.length, total: bank.items.length, legacy: record.legacyCount,
    main: Math.min(60, submitted), supplement: Math.min(9, Math.max(0, submitted - 60)),
    revisited: Math.max(0, submitted - 69), deferred: answers.filter(a => a.deferred).length, blocks
  }
  if (summary.pending) {
    const i = run ? index(run) : 0
    const item = bank.items[i]
    summary.next = item.id
    summary.block = blockOf(item)
    summary.position = i - bank.items.findIndex(x => blockOf(x) === summary.block) + 1
  }
  return summary
}

export function baselineView(catalog, record, run) {
  const { bank } = catalog
  const q = run.record
  const result = { ...viewHeader(run), title: 'Fire baseline', record: {}, academy: status(bank, record, run) }
  if (run.finished) {
    result.report = report(bank, run)
    result.report.records.forEach((entry, i) => {
      const item = bank.items[i], response = q.answers[i]
      const form = item.forms[response.form]
      Object.assign(entry, {
        prompt: form.prompt, answer: response.text, minimum: form.key,
        note: q.marks[i].note, deferral: response.deferral, refs: references(bank, item)
      })
    })
    return result
  }
  verifyGroup(bank, run)
  const i = index(run), item = bank.items[i]
  result.variant = q.variants[item.id] || 'C'
  const form = item.forms[result.variant]
  result.prompt = form.prompt
  if (run.stage === 'probe') return result
  ensure(run.stage === 'compare' && i < q.answers.length &&
    !bank.items.slice(q.answers.length).some(x => x.group === item.group), 'Finish the set before comparing.')
  return {
    ...result, response: q.answers[i], minimum: form.key,
    refs: references(bank, item), later: LATER[item.id] || null
  }
}

export function priorExposure(bank, record, item, compared) {
  return record.prior.includes(item.id) || (record.legacyCount > 0 && !!item.prior) ||
    record.completed.includes(item.unit) ||
    bank.items.slice(0, compared).some(x => x.overlap === item.overlap)
}

function snapshot(bank, record, run, item, body, stamp) {
  const q = run.record
  const deferred = body.action === 'defer', missed = body.action === 'miss'
  const answer = text(body.text, !(deferred || missed))
  const confidence = body.confidence ?? (missed ? 'low' : deferred ? 'unsure' : null)
  const memory = body.memory ?? 'unsure', exposure = body.exposure ?? 'unsure'
  ensure(CONFIDENCE.includes(confidence), 'Select confidence, or choose Unsure.')
  ensure(MEMORY.includes(memory) && EXPOSURE.includes(exposure), 'Check the response details.')
  const prior = own(q.variants, item.id) || priorExposure(bank, record, item, q.marks.length)
  return {
    id: item.id, at: stamp, unit: item.unit, objective: item.objective, form: q.variants[item.id] || 'C',
    text: missed && !answer ? 'I don’t recall.' : answer, confidence, memory,
    exposure: prior ? 'reviewed' : exposure, help: !!body.help, deferred, missed,
    deferral: deferred ? text(body.reason, true, 1000) : ''
  }
}

export function comparison(answer, body, stamp) {
  const choice = answer.deferred ? 'deferred' : answer.missed ? 'wrong' : body.rating
  ensure(answer.deferred || CHOICES.includes(choice), 'Choose the closest comparison.')
  let score = POINTS[choice] ?? null
  if (answer.help && score !== null) score = Math.min(1, score)
  let reason = 'Independent sample'
  if (score === null) reason = 'Unresolved'
  else if (answer.help) reason = 'Supported'
  else if (choice === 'model') reason = 'Misconception'
  else if (answer.memory === 'new') reason = 'New to me'
  else if (score === 0) reason = ['2018', 'later'].includes(answer.memory) ? 'Recall gap' : 'History unclear'
  else if (score === 2) reason = 'Rusty'
  else if (answer.confidence === 'low') reason = 'Check again'
  else if (answer.exposure !== 'fresh') reason = 'Prior or uncertain exposure'
  return {
    id: answer.id, at: stamp, choice, score, reason,
    note: text(body.text, false), changed: !!body.changed,
    independent: score !== null && !answer.help && answer.exposure === 'fresh'
  }
}

export function submitBaseline(catalog, record, run, body, stamp) {
  const { bank } = catalog
  verifyGroup(bank, run)
  const q = run.record, i = index(run), item = bank.items[i]
  let stage = run.stage
  if (stage === 'probe') {
    ensure(['answer', 'miss', 'defer', 'alternate'].includes(body.action), 'Choose how to record this question.')
    if (body.action === 'alternate') {
      ensure(!own(q.variants, item.id), 'Both forms have been shown.')
      ensure(!run.draft.trim() && !text(body.text, false), 'Clear the draft or submit it before changing the example.')
      q.variants[item.id] = 'B'
    } else {
      q.answers.push(snapshot(bank, record, run, item, body, stamp))
      if (bank.items[i + 1]?.group !== item.group) stage = 'compare'
    }
  } else {
    ensure(stage === 'compare' && body.action === 'compare', 'Complete the comparison first.')
    q.marks.push(comparison(q.answers[i], body, stamp))
    if (q.marks.length === q.answers.length) stage = q.answers.length === bank.items.length ? 'done' : 'probe'
  }
  advance(record, run, stage, stamp)
  if (stage === 'probe') q.prep = receipt(bank, run)
  if (stage === 'done') {
    delete q.prep
    schedule(bank, record, run, stamp)
  }
}

function evaluate(answer, mark) {
  const { score } = mark
  if (mark.choice === 'model' || ([0, 2].includes(score) && answer.confidence === 'high' &&
      !answer.help && !answer.missed)) return [0, 'Recheck your explanation']
  if (mark.changed) return [1, 'Compare 2018 with current evidence']
  if (score === null) return [4, 'Resolve an open question']
  if (answer.memory === 'new') return [5, 'Learn for the first time']
  if (score <= 1) return [2, 'Rebuild from a worked example']
  if (score === 2) return [3, 'Practise the missing step']
  if (answer.confidence === 'low' || !mark.independent) return [6, 'Try another example without help']
  return [7, 'Verify later in a different case']
}

function results(bank, run) {
  return run.record.marks.map((mark, i) => {
    const a = run.record.answers[i]
    const [rank, task] = evaluate(a, mark)
    return {
      id: a.id, unit: a.unit, objective: a.objective, memory: a.memory, confidence: a.confidence,
      exposure: a.exposure, assisted: a.help, score: mark.score, category: mark.reason,
      independent: mark.independent, changed: mark.changed, rank, task,
      later: LATER[a.id] || null, subjects: subjects(bank.items[i])
    }
  })
}

export function comparedToday(catalog, record, unit, day) {
  const run = baseline(record)
  if (!run) return false
  const items = catalog.bank.items
  const overlaps = new Set(items.filter(x => x.unit === unit).map(x => x.overlap))
  const modules = new Set(catalog.lessons[unit]?.modules || [])
  return run.record.marks.some((mark, i) => {
    const item = items[i]
    return mark.at.slice(0, 10) === day &&
      (item.unit === unit || overlaps.has(item.overlap) || subjects(item).some(m => modules.has(m)))
  })
}

function schedule(bank, record, run, stamp) {
  const evidence = results(bank, run)
  let distance = 0
  for (const block of ['D2', 'D3', 'D4', 'D5', 'D6', 'D7']) {
    const pick = evidence.find(row => row.id.startsWith(block) && row.rank === 7 &&
      !evidence.some(x => x.unit === row.unit && x.rank < 7) && !record.cards.some(c => c.unit === row.unit))
    if (pick) record.cards.push(card(pick.unit, shift(stamp.slice(0, 10), ++distance), 'Verify after baseline · ' + pick.id))
  }
}

function report(bank, run) {
  const records = results(bank, run), counts = {}
  for (const row of records) counts[row.category] = (counts[row.category] || 0) + 1
  const original = records.filter(x => x.memory === '2018')
  const eligible = original.filter(x => x.independent && !x.later)
  const recalled = eligible.filter(x => x.score >= 3).length
  const partial = eligible.filter(x => x.score === 2).length
  return {
    records, counts, compared: records.filter(x => x.score !== null).length, trained: original.length,
    ontario: {
      eligible: eligible.length, recalled, partial, missed: eligible.length - recalled - partial,
      other: original.length - eligible.length, later: original.filter(x => x.later).length
    },
    independent: records.filter(x => x.independent).length,
    changed: records.filter(x => x.changed).length, urgent: records.filter(x => x.rank === 0).length
  }
}

function plan(catalog, record, run, completed, recent) {
  const ranked = new Map(), topics = new Map(), latest = new Map(), taught = new Set()
  for (const e of results(catalog.bank, run)) {
    if (!ranked.has(e.unit) || ranked.get(e.unit).rank > e.rank) ranked.set(e.unit, e)
    const weight = e.changed ? 10 : Math.max(0, 6 - e.rank)
    for (const module of e.subjects) {
      if (!topics.has(module) || topics.get(module).weight < weight) topics.set(module, { weight, id: e.id })
    }
  }
  for (const e of record.focus) {
    if (!ranked.has(e.unit)) ranked.set(e.unit, { ...e, task: 'Revisit an earlier Academy gap' })
  }
  for (const row of recent) {
    if (row.course !== 'fire' || row.finished < run.finished) continue
    if (!latest.has(row.unit)) latest.set(row.unit, row)
    if (row.mode === 'lesson') taught.add(row.unit)
  }
  const groups = Object.fromEntries(Object.keys(TRACKS).map(k => [k, []]))
  for (const lesson of Object.values(catalog.lessons)) {
    if (lesson.course !== 'fire') continue
    const unit = lesson.id, result = ranked.get(unit), last = latest.get(unit)
    let rank = result?.rank ?? 6, evidence = result?.id || '', reason = result?.task || 'Extend to a different setting'
    if (last && (last.rating !== 'met' || last.hint)) {
      rank = last.confidence === 'high' ? 0 : 1
      evidence = 'Later review'
      reason = 'Rebuild after a difficult check'
    } else if (last?.mode === 'review' && !last.seen && !last.primed) {
      rank = 8
      evidence = 'Later review'
      reason = 'Independent example met. Maintain with spacing'
    }
    if (completed.has(unit) && (taught.has(unit) || rank > 4)) continue
    let lane = lesson.track || (result || Number(unit.slice(1)) <= 42 ? 'refresh' : 'expansion')
    if (lane === 'refresh' && result?.category === 'New to me' && rank >= 5) lane = 'expansion'
    if (lane !== 'refresh' && !result && !last) {
      const related = lesson.modules.map(module => topics.get(module)).filter(Boolean)
        .sort((a, b) => b.weight - a.weight || b.id.localeCompare(a.id))[0]
      rank = 10 - (related?.weight || 0)
      evidence = related?.weight ? related.id : ''
      reason = {
        updates: 'Compare the dates, evidence and Ontario applicability',
        mexico: 'Translate the concept into local context', expansion: 'Extend your reasoning to a new case'
      }[lane]
    }
    groups[lane].push({ unit, title: lesson.title, reason, evidence, rank })
  }
  const lanes = Object.entries(groups).map(([id, items]) => ({
    id, title: TRACKS[id], items: items.sort((a, b) => a.rank - b.rank || a.unit.localeCompare(b.unit))
  }))
  const cycle = ['refresh', 'refresh', 'updates', 'mexico', 'refresh', 'expansion']
  const queues = Object.fromEntries(lanes.map(lane => [lane.id, [...lane.items]]))
  const ahead = []
  for (let i = 0; i < 3; i++) {
    const choices = cycle.map((_, n) => cycle[(taught.size + i + n) % cycle.length])
    const selected = queues.refresh[0]?.rank === 0 ? 'refresh' : choices.find(k => queues[k].length)
    if (!selected) break
    ahead.push({ ...queues[selected].shift(), track: TRACKS[selected] })
  }
  return { lanes, ahead, next: ahead[0] || null, track: ahead[0]?.track || null }
}

export function annotate(catalog, record, state, completed) {
  const run = baseline(record)
  const summary = status(catalog.bank, record, run)
  state.academy = summary
  if (summary.pending) return
  summary.report = report(catalog.bank, run)
  summary.plan = plan(catalog, record, run, completed, state.recent)
  if (summary.plan.next && !state.active.some(a => a.course === 'fire' && a.mode === 'lesson')) {
    state.recommended.fire = summary.plan.next.unit
  }
}

export function focus(catalog, record, unit) {
  const run = baseline(record)
  if (!run?.finished) return []
  return results(catalog.bank, run).filter(r => r.unit === unit).sort((a, b) => a.rank - b.rank).slice(0, 3)
    .map(e => ({
      sample: e.id, training: e.memory, selfComparison: e.category,
      task: e.task, confidence: e.confidence, askedForDateCheck: e.changed
    }))
}
