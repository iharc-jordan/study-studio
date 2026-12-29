import { screens, recoveredDraft } from '../web/screens.mjs'
import { createRecord, request } from '../web/core/engine.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const catalog = JSON.parse(fs.readFileSync(new URL('../web/data/catalog.json', import.meta.url)))
test('draft recovery shows unsaved fire selections and protects free text', () => {
  const fields = recoveredDraft({ memory: '2018', exposure: 'reviewed', text: '', help: true })
  assert.match(fields, /Ontario training in 2018/)
  assert.match(fields, /reviewed something similar/)
  assert.match(fields, /Help used/)
  assert.doesNotMatch(fields, /textarea/)
  const comparison = recoveredDraft({ rating: 'partial', changed: true, text: '</textarea><b>Example' })
  assert.match(comparison, /Partly there/)
  assert.match(comparison, /Marked as taught differently/)
  assert.match(comparison, /&lt;\/textarea&gt;&lt;b&gt;Example/)
  assert.doesNotMatch(comparison, /No help marked/)
})
function model(seed) {
  const rec = createRecord(catalog, seed)
  const call = (path, body) => request(catalog, rec, path, body)
  const render = (viewName, run) => {
    const data = call('state')
    const s = screens({
      viewName,
      data,
      run,
      store: { options: {}, status: { text: 'Saved' }, name: '<svg onload="x">' },
      bookFilter: '',
      bookCategory: 'All',
      reviewCourse: 'all',
    })
    const page = s.nav() + s.topbar() + s.page() + s.tabs()
    assert.doesNotMatch(page, /undefined|NaN|<svg onload=/)
    return page
  }
  return { call, render }
}
test('all main routes render without a previous record, HTML in a name is escaped', () => {
  const { render } = model()
  for (const view of ['today', 'es', 'courses', 'fire', 'review', 'library', 'map', 'progress']) {
    const page = render(view)
    assert.match(page, /&lt;svg/)
    assert.ok(page.includes('<h1>'))
  }
  assert.match(render('today'), /Start lesson/)
  assert.doesNotMatch(render('progress'), /Last wording|Earlier A1|2 confirmed/)
})
test('lesson and baseline screens protect answers, transcript and sources', () => {
  const { render, call } = model()
  const lesson = call('begin', { unit: 'ES01' })
  assert.match(render('lesson', lesson), /Predict/)
  const baseline = call('begin', { unit: 'academy' })
  const probe = render('lesson', baseline)
  assert.doesNotMatch(probe, /What to look for|id="chat"|href="https:/)
  assert.match(probe, /from memory/)
  const key = catalog.bank.items[0].forms.C.key
  assert.ok(!probe.includes(key))
})
test('previous fire answers are distinct from the remaining assessment', () => {
  const { render, call } = model({ legacyCount: 4 })
  const expected = call('state').academy
  assert.ok(render('today').includes('4 earlier answers saved'))
  assert.ok(render('today').includes('Start ' + expected.next))
  assert.ok(render('today').includes(expected.total + ' remaining'))
  call('begin', { unit: 'academy' })
  assert.match(render('today'), /Resume/)
  assert.ok(render('fire').includes('Earlier answers'))
  assert.match(render('library'), /<article class="source">.*<h2>/)
})
test('all steps of a Spanish lesson render including the language builder and rating', () => {
  const { render, call } = model()
  let r = call('begin', { unit: 'ES03' })
  while (!r.finished) {
    const page = render('lesson', r)
    if (r.stage === 'learn') assert.ok(page.includes('Build the phrase'))
    if (r.stage === 'check')
      assert.doesNotMatch(page, /One possible answer|Talk it through|id="chat"|type="range"/)
    r = call('submit', {
      id: r.id,
      rev: r.rev,
      draftVersion: r.draftVersion,
      text: '<svg onload="x">',
      confidence: 'low',
      rating: 'partial',
    })
  }
  assert.match(render('lesson', r), /Saved comparison/)
  assert.match(render('progress'), /Review attempts/)
})
