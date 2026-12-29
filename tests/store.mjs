import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Workspace, createDocument, summary, pristine } from '../web/store.mjs'
import { newCode, normalizeCode, displayCode, keysFor, seal, unseal } from '../web/vault.mjs'
import { conflict, exportText, fitsBackup } from '../web/platform.mjs'
import { request } from '../web/core/engine.mjs'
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

// Hold the next operation precisely between two commits. No timers, actual
// accounts or network requests are needed to reproduce a slow device.
function hold(object, method) {
  const call = object[method].bind(object)
  let enter, release
  const started = new Promise((resolve) => {
    enter = resolve
  })
  const ready = new Promise((resolve) => {
    release = resolve
  })
  object[method] = async (...args) => {
    object[method] = call
    enter()
    await ready
    return call(...args)
  }
  return { started, release }
}
const stale = { code: 'storage_conflict' }

async function sharedLesson() {
  const s = setup()
  const a = await s.open()
  const storage = memory()
  const b = await s.open(storage)
  const doc = createDocument(catalog)
  const yesterday = new Date(Date.now() - 86400000)
  const run = request(catalog, doc.record, 'begin', { unit: 'ES01' }, yesterday)
  const ref = { id: run.id, rev: run.rev, draftVersion: 0 }
  request(catalog, doc.record, 'submit', { ...ref, text: 'Initial prediction' }, yesterday)
  ref.rev++
  await a.restore(await a.preview(JSON.stringify(doc)))
  await s.pair(a)
  await a.sync()
  await s.pair(b)
  return { s, a, b, storage, ref }
}

async function conflictingDrafts() {
  const s = setup()
  const a = await s.open()
  const storage = memory()
  const b = await s.open(storage)
  const run = await a.api('begin', { unit: 'ES01' })
  await s.pair(a)
  await a.sync()
  await s.pair(b)
  const write = (client, text, draftVersion = 0) =>
    client.api('draft', { id: run.id, rev: run.rev, draftVersion, text })
  await write(a, 'sent first')
  await write(b, 'still typing')
  await a.sync()
  assert.equal(await b.sync(), false)
  assert.equal(b.status.kind, 'conflict')
  return { s, a, b, storage, write }
}

test('an edit during conflict requires a fresh comparison and can still be chosen or exported', async () => {
  const { s, b, write } = await conflictingDrafts()
  const old = await b.comparison()
  await write(b, 'complete sentence', 1)
  assert.equal(old.current.record.runs[0].draft, 'still typing')
  assert.equal(JSON.parse(await b.backup()).record.runs[0].draft, 'complete sentence')
  await assert.rejects(b.resolve('local'), stale)
  await assert.rejects(b.resolve('remote'), stale)
  assert.equal((await b.comparison()).current.record.runs[0].draft, 'complete sentence')
  assert.equal(await b.resolve('local'), true)
  assert.equal(s.get().document.record.runs[0].draft, 'complete sentence')
  assert.equal(JSON.parse(await b.backup(true)).record.runs[0].draft, 'sent first')
})

test('a second tab can update the draft during the final comparison check', async () => {
  const { s, b, storage, write } = await conflictingDrafts()
  const other = await s.open(storage)
  await b.comparison()
  const wait = hold(b.vault, 'read')
  const choice = b.resolve('remote')
  await wait.started
  await write(other, 'typed in another tab', 1)
  wait.release()
  await assert.rejects(choice, stale)
  assert.equal((await b.comparison()).current.record.runs[0].draft, 'typed in another tab')
  await b.resolve('remote')
  assert.equal(JSON.parse(await b.backup(true)).record.runs[0].draft, 'typed in another tab')
})

test('an incoming revision changed after comparison is never silently accepted', async () => {
  const { a, b, write } = await conflictingDrafts()
  await b.comparison()
  await write(a, 'second remote version', 1)
  await a.sync()
  await assert.rejects(b.resolve('remote'), stale)
  await assert.rejects(b.resolve('remote'), stale)
  assert.equal((await b.comparison()).remote.document.record.runs[0].draft, 'second remote version')
  await b.resolve('remote')
  assert.equal((await b.readDocument()).record.runs[0].draft, 'second remote version')
  assert.equal(JSON.parse(await b.backup(true)).record.runs[0].draft, 'still typing')
})

test('another tab can clear a conflict or disconnect without leaving an unusable comparison', async () => {
  for (const disconnect of [true, false]) {
    const { s, b, storage } = await conflictingDrafts()
    const other = await s.open(storage)
    if (disconnect) await other.disconnect()
    else {
      await other.sync()
      await other.comparison()
      await other.resolve('local')
    }
    assert.equal(await b.comparison(), null)
    assert.equal(b.problem, null)
    assert.equal(b.paired, !disconnect)
    assert.equal(b.status.kind, disconnect ? 'local' : 'ok')
  }
})

test('a late preview during desktop bootstrap cannot replace a new local edit', async () => {
  const s = setup()
  const storage = memory()
  const a = await s.open(storage)
  const b = await s.open(storage)
  const makeVault = a.makeVault
  let ready
  const made = new Promise((resolve) => {
    ready = resolve
  })
  a.makeVault = (keys) => {
    const vault = makeVault(keys)
    ready(hold(vault, 'read'))
    return vault
  }
  const pending = a.previewPair(s.code)
  const wait = await made
  await wait.started
  await b.api('note', note('local while waiting'))
  wait.release()
  await assert.rejects(pending, stale)
  assert.equal(a.canBootstrap, false)
  assert.equal((await a.readDocument()).record.notes[0].text, 'local while waiting')
  assert.equal(await storage.getPairing(), null)
})

test('two simultaneous pairs and a stale disconnect cannot erase the winning code', async () => {
  const s = setup()
  const storage = memory()
  const a = await s.open(storage)
  const b = await s.open(storage)
  const codes = [s.code, newCode()]
  const previews = await Promise.all([a.previewPair(codes[0]), b.previewPair(codes[1])])
  const results = await Promise.allSettled([a.connect(previews[0]), b.connect(previews[1])])
  const winner = results.findIndex((r) => r.status === 'fulfilled')
  assert.notEqual(winner, -1)
  assert.equal(results[1 - winner].reason.code, stale.code)
  assert.equal(await storage.getPairing(), codes[winner])
  const other = await s.open(storage)
  await other.disconnect()
  await other.connect(await other.previewPair(codes[winner]))
  await assert.rejects([a, b][winner].disconnect(), stale)
  assert.equal(await storage.getPairing(), codes[winner])
  assert.equal(await other.code(), codes[winner])
})

test('pairing works without Web Locks and bypasses a throwing lock API on the native scheme', async (t) => {
  const previous = ['navigator', 'location'].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ])
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  const s = setup()
  const client = await s.open()
  const fake = {}
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: fake })
  await s.pair(client)
  let attempts = 0
  fake.locks = {
    request: async () => {
      attempts++
      throw Error('origin cannot use locks')
    },
  }
  await client.disconnect()
  assert.equal(attempts, 1)
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'studio:' } })
  await s.pair(client)
  assert.equal(attempts, 1)
  assert.equal(await client.code(), s.code)
})

test('failed pairing commit restores the original code and never runs a lock callback twice', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
    else delete globalThis.navigator
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { locks: { request: async (_, callback) => callback() } },
  })
  const s = setup()
  const storage = memory()
  const client = await s.open(storage)
  await s.pair(client)
  let writes = 0
  storage.write = async () => {
    writes++
    throw Error('storage unavailable')
  }
  await assert.rejects(client.disconnect(), /storage unavailable/)
  assert.equal(writes, 1)
  assert.equal(await client.code(), s.code)
  assert.equal(client.paired, true)
})

test('recovering a missing pairing key preserves unsent offline work', async () => {
  const { s, storage, b } = await sharedLesson()
  await b.api('note', note('local before reconnect'))
  await storage.setPairing(null)
  const reopened = await s.open(storage)
  assert.equal(reopened.paired, false)
  await s.pair(reopened)
  assert.equal(reopened.db.link.dirty, true)
  await reopened.sync()
  assert.equal(s.get().document.record.notes[0].text, 'local before reconnect')
})

test('a delayed receive cannot relink a disconnected workspace', async () => {
  const { s, a, b, storage } = await sharedLesson()
  const other = await s.open(storage)
  await a.api('note', note('remote'))
  await a.sync()
  const wait = hold(b.vault, 'read')
  const pending = b.sync()
  await wait.started
  await other.disconnect()
  wait.release()
  assert.equal(await pending, false)
  assert.equal(b.paired, false)
  assert.equal(b.status.kind, 'local')
  assert.equal((await b.readDocument()).record.notes.length, 0)
  assert.equal(await storage.getPairing(), null)
})

test('pause after an offline lesson survives reopen and reaches the other device', async () => {
  const { s, a, b, storage, ref } = await sharedLesson()
  s.setOffline(true)
  await b.api('touch', ref)
  await b.api('pause', ref)
  const before = (await b.readDocument()).record
  assert.equal(before.runs[0].studyDays.length, 2)
  assert.ok(before.runs[0].seconds >= 35)
  assert.equal(b.db.link.dirty, true)
  assert.equal(await b.sync(), false)
  const reopened = await s.open(storage)
  s.setOffline(false)
  await reopened.sync()
  await a.sync()
  assert.deepEqual((await a.readDocument()).record, before)
  assert.equal(reopened.db.link.dirty, false)
})

test('a passive pause and a real edit merge in either upload order without a conflict', async () => {
  for (const editFirst of [true, false]) {
    const { a, b, ref } = await sharedLesson()
    await a.api('note', note('important'))
    await b.api('pause', ref)
    const paused = (await b.readDocument()).record
    const [first, second] = editFirst ? [a, b] : [b, a]
    await first.sync()
    assert.equal(await second.sync(), true)
    await first.sync()
    for (const client of [first, second]) {
      const current = (await client.readDocument()).record
      assert.equal(current.notes[0].text, 'important')
      assert.deepEqual(current.activity, paused.activity)
      assert.deepEqual(current.runs, paused.runs)
      assert.equal(client.problem, null)
      assert.equal(client.db.link.dirty, false)
    }
  }
})

test('pause during a note upload is included even if the content ID has not changed', async () => {
  const { a, b, ref } = await sharedLesson()
  await b.api('note', note('pending'))
  const wait = hold(b.vault, 'write')
  const pending = b.sync()
  await wait.started
  await b.api('pause', ref)
  wait.release()
  assert.equal(await pending, true)
  await a.sync()
  assert.deepEqual((await a.readDocument()).record, (await b.readDocument()).record)
  assert.equal(b.db.link.dirty, false)
})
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

test('large indented backups restore and export compactly for older clients', async () => {
  const { open } = setup()
  const source = await open()
  await source.api('note', note('é'.repeat(1500)))
  const doc = await source.readDocument()
  const first = doc.record.notes[0]
  doc.record.notes = Array.from({ length: 4000 }, (_, i) => ({ ...first, n: i + 1 }))
  const legacy = JSON.stringify(doc, null, 2)
  const oldLimit = 12 * 1024 * 1024
  assert.ok(Buffer.byteLength(legacy) > oldLimit)
  await source.restore(await source.preview(legacy))
  const compact = await source.backup()
  assert.ok(Buffer.byteLength(compact) <= oldLimit)
  const target = await open()
  await target.restore(await target.preview(compact))
  assert.deepEqual((await target.readDocument()).record.notes, doc.record.notes)
})

test('the 32 MiB backup limit counts UTF-8 bytes before parsing or downloading', async () => {
  const client = await setup().open()
  const current = await client.backup()
  const limit = 32 * 1024 * 1024
  const boundary = current.padEnd(limit)
  assert.equal((await client.preview(boundary)).document.id, JSON.parse(current).id)
  const oversized = '漢'.repeat(Math.floor(limit / 3) + 1)
  assert.ok(oversized.length < 12 * 1024 * 1024 && Buffer.byteLength(oversized) > limit)
  await assert.rejects(client.preview(oversized), /32 MiB/)
  await assert.rejects(exportText(oversized, 'test.json'), /32 MiB/)
  assert.equal(await client.backup(), current)
})

test('older oversized records can be archived and reduced without allowing new growth', async () => {
  const { open } = setup()
  const storage = memory()
  const source = await open(storage)
  await source.api('note', note('漢'.repeat(1500)))
  // An older browser could already have saved a larger document.
  const row = await storage.read()
  const db = JSON.parse(row.value)
  const first = db.document.record.notes[0]
  db.document.record.notes = Array.from({ length: 7400 }, (_, i) => ({ ...first, n: i + 1 }))
  await storage.write(row.version, JSON.stringify(db))
  const client = await open(storage)
  assert.equal(fitsBackup(await client.backup()), false)
  const before = client.version
  await assert.rejects(client.api('note', note('Keep the original safe')), /32 MiB/)
  assert.equal(client.version, before)
  await client.api('delete_note', { original: first })
  assert.equal(client.version, before + 1)
  assert.equal(client.db.document.record.notes.length, 7399)
})
