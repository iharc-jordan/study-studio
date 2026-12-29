import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRecord, request, validateRecord } from '../web/core/engine.mjs'
import { fold, journal, journalTabs } from '../web/journal.mjs'

const catalog = JSON.parse(readFileSync(new URL('../web/data/catalog.json', import.meta.url)))
function session() {
  const record = createRecord(catalog)
  const api = (path, body) => request(catalog, record, path, body)
  const note = (text, course = 'es', kind = 'Learning note') => api('note', { text, course, kind })
  return { record, api, note }
}

test('notebook search ignores accents, case and surrounding spaces', () => {
  assert.equal(fold('  ¿Un CAFÉ, señor?  '), '¿un cafe, senor?')
  assert.equal(fold('Agüita'), fold('agu\u0308ita'))
  assert.match(journalTabs('progress/history'), /data-val="progress\/history"[^>]*aria-current="page"/)
  assert.match(journal({ heldNotes: 1 }, 'progress/notebook'), /One fire note is saved/)
  assert.match(journal({}, 'progress/history'), /Fresh reviews/)
})

test('delete renumbers notes and stale editors cannot modify the new occupant of an index', () => {
  const { record, api, note } = session()
  for (const text of ['Uno', 'Dos', 'Tres']) note(text)
  const [third, second, first] = api('state').notes
  api('delete_note', { original: first })
  assert.deepEqual(
    record.notes.map((n) => [n.n, n.text]),
    [
      [1, 'Dos'],
      [2, 'Tres'],
    ],
  )
  for (const original of [second, third]) {
    assert.throws(() => api('edit_note', { ...original, text: 'wrong', original }), /changed/)
    assert.throws(() => api('delete_note', { original }), /changed/)
  }
  assert.deepEqual(
    record.notes.map((n) => n.text),
    ['Dos', 'Tres'],
  )
  validateRecord(catalog, record)
})

test('edited notes keep the original date and reject stale or incomplete replacements', () => {
  const { record, api, note } = session()
  note('Puedo pedir un agua')
  const [original] = api('state').notes
  const update = { ...original, original, kind: 'Question', text: '¿Me da un agua?' }
  api('edit_note', update)
  const [changed] = api('state').notes
  assert.equal(changed.stamp, original.stamp)
  assert.equal(changed.text, update.text)
  assert.equal(changed.kind, 'Question')
  assert.throws(() => api('delete_note', { original }), /changed/)
  for (const bad of [{ text: ' ' }, { text: 'x'.repeat(1501) }, { course: 'other' }, { kind: 'other' }]) {
    assert.throws(() => api('edit_note', { ...update, original: changed, ...bad }))
  }
  assert.deepEqual(api('state').notes, [changed])
  validateRecord(catalog, record)
})

test('history retains older notes while fire material stays hidden during the baseline', () => {
  const { api, note } = session()
  for (let i = 1; i <= 121; i++) note('Nota ' + i)
  note('Protected study note', 'fire')
  note('Display problem', 'fire', 'Technical issue')
  const { notes, heldNotes } = api('state')
  assert.equal(notes.length, 122)
  assert.equal(notes.at(-1).text, 'Nota 1')
  assert.equal(notes[0].text, 'Display problem')
  assert.equal(heldNotes, 1)
  assert(!notes.some((n) => n.text.includes('Protected')))
})
