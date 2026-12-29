// Portable study engine. Callers own storage and transactions. Load the latest
// record, apply one request, then commit only if it succeeded. All responses
// are detached so UI edits never mutate a saved answer or the course catalog.
import {
  SCHEMA, addNote, reviseNote, card, checkEdition, checkRevision, clock, copy, ensure, text, timestamp
} from './common.mjs'
import { baseline, baselineView, submitBaseline } from './academy.mjs'
import { audioLine, begin, lessonView, replaceAudio, submitLesson } from './lessons.mjs'
import { context, saveMessages } from './tutor.mjs'
import { state } from './state.mjs'
import { draftForm, validateCatalog, validateRecord } from './validate.mjs'

export { validateCatalog, validateRecord }

export function createRecord(catalog, seed = {}, when = new Date()) {
  validateCatalog(catalog)
  const record = {
    schema: SCHEMA, edition: catalog.edition, installed: timestamp(when).slice(0, 10),
    completed: seed.completed ?? [], legacyCount: seed.legacyCount ?? 0, prior: seed.prior ?? [],
    focus: seed.focus ?? [], priority: seed.priority ?? [],
    cards: (seed.cards ?? []).map(c => card(c.unit, c.due, c.reason)),
    runs: [], notes: [], activity: []
  }
  validateRecord(catalog, record)
  return copy(record)
}

function view(catalog, record, run) {
  return run.mode === 'baseline' ? baselineView(catalog, record, run) : lessonView(catalog, record, run)
}

function dispatch(catalog, record, path, body, stamp) {
  const pending = !baseline(record)?.finished
  switch (path) {
    case 'state':
      return state(catalog, record, stamp.slice(0, 10), pending)
    case 'begin':
      return view(catalog, record, begin(catalog, record, body, stamp, pending))
    case 'note':
      addNote(record, body, stamp)
      return {}
    case 'edit_note':
    case 'delete_note':
      reviseNote(record, body, path === 'delete_note')
      return {}
  }
  const run = record.runs.find(r => r.id === body.id)
  ensure(run, 'This lesson is unavailable.')
  ensure(!pending || run.course !== 'fire' || run.mode === 'baseline', 'Fire lessons are held for your baseline.')
  if (path === 'view') return view(catalog, record, run)
  checkRevision(run, body, ['draft', 'submit', 'replace_audio'].includes(path))
  switch (path) {
    case 'draft': {
      const draft = body.text === undefined ? run.draft : body.text
      text(draft, false)
      run.form = draftForm(run, body)
      run.draft = draft
      run.draftVersion++
      clock(record, run, stamp)
      return { draftVersion: run.draftVersion, form: run.form }
    }
    case 'touch':
    case 'pause':
      clock(record, run, stamp)
      return {}
    case 'submit': {
      const fields = { text: run.draft, ...run.form, ...body }
      if (run.mode === 'baseline') submitBaseline(catalog, record, run, fields, stamp)
      else submitLesson(catalog, record, run, fields, stamp)
      return view(catalog, record, run)
    }
    case 'audio':
      return { line: audioLine(catalog, run) }
    case 'played':
      audioLine(catalog, run)
      if (run.stage === 'check') run.record.plays++
      return { plays: run.record.plays }
    case 'replace_audio':
      replaceAudio(catalog, record, run, stamp)
      return view(catalog, record, run)
    case 'context':
      return context(catalog, record, run)
    case 'messages':
      return saveMessages(run, body, stamp)
    default:
      throw new Error('Unknown study request.')
  }
}

export function request(catalog, record, path, body = {}, when = new Date()) {
  checkEdition(catalog, record)
  ensure(typeof path === 'string' && body && typeof body === 'object' && !Array.isArray(body), 'Invalid study request.')
  return copy(dispatch(catalog, record, path.replace(/^\//, ''), body, timestamp(when)))
}
