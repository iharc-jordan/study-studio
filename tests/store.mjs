import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Workspace, createDocument, summary, pristine } from '../web/store.mjs'
import { newCode, normalizeCode, displayCode, keysFor, seal, unseal } from '../web/vault.mjs'
import { conflict } from '../web/platform.mjs'
const catalog = JSON.parse(fs.readFileSync(new URL('../web/data/catalog.json', import.meta.url)))
const note = (text) => ({ kind: 'Learning note', course: 'es', text })
function memory() {
  let version = 0,
    value = null,
    code = null
  return {
    read: async () => ({ version, value }),
    write: async (v, data) => {
      if (v !== version) throw conflict()
      value = data
      return ++version
    },
    getPairing: async () => code,
    setPairing: async (c) => {
      code = c
    },
  }
}
function setup() {
  const code = newCode()
  let workspace = { revision: 0 }
  let offline = false,
    failed = false,
    remoteChanges = 0
  const makeVault = (keys) => ({
    keys,
    async read(v) {
      if (offline) throw Object.assign(Error('offline'), { code: 'network' })
      return { ...workspace, document: workspace.revision === v ? null : workspace.document }
    },
    async write(v, doc) {
      if (offline) throw Object.assign(Error('offline'), { code: 'network' })
      if (v !== workspace.revision) throw Object.assign(Error('conflict'), { code: 'sync_conflict' })
      workspace = { revision: v + 1, document: structuredClone(doc) }
      if (failed) {
        failed = false
        throw Object.assign(Error('offline'), { code: 'network' })
      }
      return { revision: v + 1 }
    },
  })
  const open = async (store = memory()) =>
    new Workspace(catalog, store, { auto: false, makeVault, onRemote: () => remoteChanges++ }).init()
  const pair = async (client) => client.connect(await client.previewPair(code))
  return {
    open,
    pair,
    code,
    setOffline: (x) => (offline = x),
    failOnce: () => (failed = true),
    changes: () => remoteChanges,
    get: () => workspace,
  }
}
test('26-character codes are normalized and protect Unicode study data and revisions', async () => {
  const a = newCode(),
    b = newCode()
  assert.notEqual(a, b)
  assert.equal(normalizeCode(displayCode(a).toLowerCase()), a)
  assert.throws(() => normalizeCode('abc'))
  const keys = await keysFor(a)
  const doc = { text: '¿Cuánto cuesta? 🐕', raw: 'x'.repeat(65537) }
  const enc = await seal(keys, doc, 7)
  assert.ok(!enc.includes('Cuánto') && !enc.includes(a))
  assert.deepEqual(await unseal(keys, enc, 7), doc)
  await assert.rejects(unseal(keys, enc, 6))
  await assert.rejects(unseal(await keysFor(b), enc, 7))
  await assert.rejects(unseal(keys, enc.slice(0, 60), 7))
})
test('simultaneous tabs preserve unrelated edits and reject conflicting drafts', async () => {
  const s = setup(),
    storage = memory(),
    a = await s.open(storage),
    b = await s.open(storage)
  const r = await a.api('begin', { unit: 'ES01' })
  const edit = (x, text) => x.api('draft', { id: r.id, rev: 0, draftVersion: 0, text })
  const results = await Promise.allSettled([edit(a, 'hola'), edit(b, 'agua')])
  assert.deepEqual(results.map((x) => x.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(results.find((x) => x.status === 'rejected').reason.code, 'revision_conflict')
  await Promise.all([a.api('note', note('uno')), b.api('note', note('dos'))])
  assert.equal((await a.api('state')).notes.length, 2)
  const c = await s.open(storage)
  assert.match((await c.api('view', { id: r.id })).draft, /hola|agua/)
})
test('offline edit, re-open, private pairing and second-device pull', async () => {
  const s = setup(),
    a = await s.open(),
    store = memory(),
    b = await s.open(store)
  await s.pair(a)
  await a.sync()
  await s.pair(b)
  s.setOffline(true)
  await b.api('note', note('sin internet'))
  assert.equal(await b.sync(), false)
  const c = await s.open(store)
  assert.ok(c.paired)
  assert.equal((await c.api('state')).notes[0].text, 'sin internet')
  s.setOffline(false)
  await c.sync()
  await a.sync()
  assert.equal((await a.api('state')).notes[0].text, 'sin internet')
  assert.equal(s.changes(), 1)
  assert.ok(!(await c.backup()).includes(s.code))
  await c.disconnect()
  assert.equal(c.paired, false)
  assert.equal(await store.getPairing(), null)
  assert.equal((await c.api('state')).notes.length, 1)
})
test('a lost acknowledgment does not create a false conflict', async () => {
  const s = setup(),
    a = await s.open()
  await s.pair(a)
  s.failOnce()
  assert.equal(await a.sync(), false)
  assert.equal(await a.sync(), true)
  assert.equal(a.problem, null)
  assert.equal(s.get().revision, 1)
})
for (const pick of ['local', 'remote'])
  test('conflicting devices preserve the unchosen copy and sync ' + pick, async () => {
    const s = setup(),
      a = await s.open(),
      b = await s.open()
    await s.pair(a)
    await a.sync()
    await s.pair(b)
    await a.api('note', note('remote'))
    await b.api('note', note('local'))
    await a.sync()
    assert.equal(await b.sync(), false)
    assert.equal(b.status.kind, 'conflict')
    assert.equal((await b.api('state')).notes[0].text, 'local')
    await b.resolve(pick)
    await a.sync()
    const other = pick === 'local' ? 'remote' : 'local'
    assert.equal(JSON.parse(await b.backup(true)).record.notes[0].text, other)
    assert.equal((await a.api('state')).notes[0].text, pick)
    assert.equal((await b.api('state')).notes[0].text, pick)
  })
test('failed storage commit, bad backup and outdated preview never overwrite a good copy', async () => {
  const s = setup(),
    storage = memory(),
    a = await s.open(storage)
  assert.equal(pristine(await a.readDocument()), true)
  await a.api('note', note('keep'))
  const before = await a.backup()
  const broken = JSON.parse(before)
  broken.record.runs.push({})
  await assert.rejects(a.preview(JSON.stringify(broken)))
  await assert.rejects(a.preview('bad json'))
  const preview = await a.preview(JSON.stringify(createDocument(catalog, {}, 'Fresh')))
  await a.api('note', note('other'))
  await assert.rejects(a.restore(preview))
  assert.equal(summary(await a.readDocument()).notes, 2)
  const good = await a.preview(before)
  await a.restore(good)
  assert.equal(summary(await a.readDocument()).notes, 1)
  assert.equal(summary(JSON.parse(await a.backup(true))).notes, 2)
  storage.write = async () => {
    throw Error('disk full')
  }
  await assert.rejects(a.api('note', note('breaks')))
  assert.equal((await a.api('state')).notes.length, 1)
})
