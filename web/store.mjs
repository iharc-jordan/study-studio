import { request, createRecord, validateCatalog, validateRecord } from './core/engine.mjs'
import { keysFor, normalizeCode, Vault } from './vault.mjs'
import { conflict } from './platform.mjs'

const revisionId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
const stamp = () => new Date().toISOString()
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const clone = (value) => JSON.parse(JSON.stringify(value))
const noChanges = new Set(['state', 'view', 'audio', 'context'])
const timingOnly = new Set(['touch', 'pause'])
const initialSettings = { theme: 'system', speed: 1, connectedOnce: false }
export function createDocument(catalog, seed = {}, name = '') {
  return {
    format: 'study-studio/1',
    id: revisionId(),
    savedAt: stamp(),
    name,
    record: createRecord(catalog, seed),
  }
}
export function validateDocument(catalog, doc) {
  if (
    doc?.format !== 'study-studio/1' ||
    !/^([a-f0-9]{32})$/.test(doc.id) ||
    typeof doc.id !== 'string' ||
    typeof doc.name !== 'string' ||
    doc.name.length > 32 ||
    typeof doc.savedAt !== 'string' ||
    !Number.isFinite(Date.parse(doc.savedAt)) ||
    Object.keys(doc).sort().join(',') !== 'format,id,name,record,savedAt'
  ) {
    throw new Error('Choose a Study Studio backup made by this version. Your current record is unchanged.')
  }
  validateRecord(catalog, doc.record)
  return doc
}
export function summary(doc) {
  const rec = doc.record
  return {
    date: doc.savedAt,
    name: doc.name,
    finished: rec.runs.filter((r) => r.finished).length,
    active: rec.runs.filter((r) => !r.finished).length,
    drafts: rec.runs.filter((r) => r.draft).length,
    notes: rec.notes.length,
    earlier: rec.completed.length,
    baseline: rec.runs.find((r) => r.mode === 'baseline')?.record?.answers?.length ?? 0,
    cards: rec.cards.length,
  }
}
export function pristine(doc) {
  const r = doc.record
  return (
    !r.runs.length && !r.notes.length && !r.cards.length && !r.completed.length && !r.legacyCount && !doc.name
  )
}
const fresh = (catalog) => ({
  document: createDocument(catalog),
  settings: { ...initialSettings },
  link: null,
  previous: null,
})
const checkpoint = (db, doc) => {
  if (!pristine(db.document) && db.document.id !== doc.id) db.previous = db.document
}
function checkDB(catalog, db) {
  validateDocument(catalog, db.document)
  if (db.previous) validateDocument(catalog, db.previous)
  if (
    !db.settings ||
    !['dark', 'light', 'system'].includes(db.settings.theme) ||
    ![0.8, 1, 1.15].includes(db.settings.speed)
  )
    throw new Error('Check this device’s saved settings.')
  if (
    db.link &&
    (!/^[0-9a-f]{64}$/.test(db.link.hash) || !Number.isSafeInteger(db.link.revision) || db.link.revision < 0)
  )
    throw new Error('This device needs to be paired again.')
  return db
}

export class Workspace {
  constructor(
    catalog,
    storage,
    {
      makeVault = (keys) => new Vault(keys),
      onStatus = () => {},
      onRemote = () => {},
      canReceive = () => true,
      auto = true,
    } = {},
  ) {
    validateCatalog(catalog)
    this.catalog = catalog
    this.storage = storage
    this.makeVault = makeVault
    this.onStatus = onStatus
    this.onRemote = onRemote
    this.canReceive = canReceive
    this.auto = auto
    this.status = {
      kind: 'local',
      text: 'On this device',
      message: 'Progress stays on this device until you connect it or save a backup.',
    }
    this.serial = Promise.resolve()
    this.version = -1
    this.problem = null
    this.synchronizing = null
    this.attempts = 0
  }
  async init() {
    await this.transaction((db) => db, true)
    const code = await this.storage.getPairing()
    if (this.db.link) {
      if (code) {
        const keys = await keysFor(code)
        if (keys.hash === this.db.link.hash) this.vault = this.makeVault(keys)
      }
      if (!this.vault)
        this.show(
          'error',
          'Reconnect',
          'The pairing code is missing on this device. Enter it again to resume sync.',
        )
      else this.show('pending', 'Checking sync', 'Checking the private workspace for a newer copy.')
    }
    return this
  }
  async refresh() {
    const row = await this.storage.read()
    if (this.version !== row.version) {
      this.db = row.value === null ? fresh(this.catalog) : checkDB(this.catalog, JSON.parse(row.value))
      this.version = row.version
    }
    return this.db
  }
  // Local writes serialize in-process. Transactions across tabs retry on the
  // newest row, where the study engine verifies the original draft/step ticket.
  transaction(apply, write = false) {
    const execute = async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const db = await this.refresh()
        if (!write) return apply(db)
        const next = clone(db)
        const result = apply(next)
        if (this.version > 0 && equal(next, db)) return result
        checkDB(this.catalog, next)
        try {
          const version = await this.storage.write(this.version, JSON.stringify(next))
          this.version = version
          this.db = next
          return result
        } catch (e) {
          if (e.code !== 'storage_conflict') throw e
        }
      }
      throw conflict()
    }
    const pending = this.serial.then(execute)
    this.serial = pending.catch(() => {})
    return pending
  }
  show(kind, text, message) {
    this.status = { kind, text, message }
    this.onStatus(this.status)
  }
  get options() {
    return this.db.settings
  }
  get paired() {
    return !!this.vault && this.vault.keys.hash === this.db.link?.hash
  }
  get hasPrevious() {
    return !!this.db.previous
  }
  get canBootstrap() {
    return !this.db.settings.connectedOnce && !this.db.link && pristine(this.db.document)
  }
  get name() {
    return this.db.document.name
  }
  async readDocument() {
    return this.transaction((db) => clone(db.document))
  }
  async code() {
    const code = await this.storage.getPairing()
    if (
      !code ||
      !this.paired ||
      normalizeCode(code) !== code ||
      (await keysFor(code)).hash !== this.db.link.hash
    )
      throw new Error('Reconnect this device before sharing the code.')
    return code
  }
  markChanged(db) {
    db.document.id = revisionId()
    db.document.savedAt = stamp()
    if (db.link) db.link.dirty = true
  }
  async api(path, body = {}) {
    path = path.replace(/^\//, '')
    const write = !noChanges.has(path),
      update = write && !timingOnly.has(path)
    const result = await this.transaction((db) => {
      const result = request(this.catalog, db.document.record, path, body)
      if (update) this.markChanged(db)
      return result
    }, write)
    if (update) this.queue(path === 'draft' ? 1400 : 100)
    if (path === 'pause' && this.db.link?.dirty) this.queue(10)
    return result
  }
  async preferences({ name, theme, speed }) {
    if (
      !['system', 'dark', 'light'].includes(theme) ||
      ![0.8, 1, 1.15].includes(speed) ||
      typeof name !== 'string' ||
      name.trim().length > 32
    )
      throw new Error('Check the name and app preferences.')
    let edited = false
    await this.transaction((db) => {
      db.settings = { ...db.settings, theme, speed }
      if (name.trim() !== db.document.name) {
        db.document.name = name.trim()
        this.markChanged(db)
        edited = true
      }
    }, true)
    if (edited) this.queue()
  }
  async backup(previous = false) {
    return this.transaction((db) => {
      const doc = previous ? db.previous : db.document
      if (!doc) throw new Error('No earlier local copy is available.')
      return JSON.stringify(doc, null, 2)
    })
  }
  async preview(text) {
    if (typeof text !== 'string' || text.length > 12 * 1024 * 1024)
      throw new Error('Choose a backup smaller than 12 MB.')
    let doc
    try {
      doc = JSON.parse(text)
    } catch {
      throw new Error('This file could not be read as a Studio backup.')
    }
    validateDocument(this.catalog, doc)
    const current = await this.readDocument()
    return { document: doc, current }
  }
  async restore(preview) {
    validateDocument(this.catalog, preview.document)
    await this.transaction((db) => {
      if (db.document.id !== preview.current.id) throw conflict()
      checkpoint(db, preview.document)
      db.document = clone(preview.document)
      this.markChanged(db)
    }, true)
    this.queue(50)
  }
  async previewPair(input) {
    const code = normalizeCode(input)
    const vault = this.makeVault(await keysFor(code))
    const remote = await vault.read()
    if (remote.document) validateDocument(this.catalog, remote.document)
    const current = await this.readDocument()
    if (this.db.link && this.db.link.hash !== vault.keys.hash)
      throw new Error('Disconnect this workspace before opening a different one.')
    return { vault, remote, current, code }
  }
  async connect(preview) {
    const { vault, remote, current, code } = preview
    if (this.synchronizing) await this.synchronizing
    if (remote.document) validateDocument(this.catalog, remote.document)
    const old = await this.storage.getPairing()
    await this.storage.setPairing(code)
    try {
      await this.transaction((db) => {
        if (db.document.id !== current.id) throw conflict()
        if (db.link && db.link.hash !== vault.keys.hash) throw conflict()
        if (remote.document) {
          checkpoint(db, remote.document)
          db.document = clone(remote.document)
        }
        db.link = {
          hash: vault.keys.hash,
          revision: remote.revision,
          dirty: !remote.document,
          lastSync: remote.updated || null,
        }
        db.settings.connectedOnce = true
      }, true)
    } catch (e) {
      await this.storage.setPairing(old || null)
      throw e
    }
    this.vault = vault
    this.problem = null
    if (!remote.document) this.queue(10)
    else this.synced()
  }
  async disconnect() {
    clearTimeout(this.timer)
    if (this.synchronizing) await this.synchronizing
    await this.transaction((db) => {
      db.link = null
      db.settings.connectedOnce = true
    }, true)
    await this.storage.setPairing(null)
    this.vault = null
    this.problem = null
    this.show('local', 'On this device', 'Disconnected. The local record remains on this device.')
  }
  queue(delay = 250) {
    if (!this.paired || this.problem) return
    this.show('pending', 'Saved locally', 'Your work is on this device. Sync will retry automatically.')
    if (!this.auto) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.sync(), delay)
  }
  synced() {
    this.attempts = 0
    this.show('ok', 'Synced', 'Your private workspace and this device are up to date.')
  }
  sync() {
    if (this.synchronizing) return this.synchronizing
    if (!this.paired || this.problem) return Promise.resolve(false)
    clearTimeout(this.timer)
    this.synchronizing = this.reconcile()
      .catch((e) => {
        this.show('error', e.code === 'network' ? 'Offline' : 'Check sync', e.message)
        if (e.code === 'network' && this.auto) {
          clearTimeout(this.timer)
          this.timer = setTimeout(() => this.sync(), Math.min(120000, 4000 * 2 ** this.attempts++))
        }
        return false
      })
      .finally(() => {
        this.synchronizing = null
        if (this.paired && this.db.link.dirty && !this.problem && this.status.kind !== 'error') this.queue()
      })
    return this.synchronizing
  }
  async reconcile() {
    const snap = await this.transaction((db) => ({ link: clone(db.link), doc: clone(db.document) }))
    const remote = this.vault
    if (!snap.link || !remote || remote.keys.hash !== snap.link.hash) return false
    const base = snap.link.revision
    this.show('syncing', 'Syncing', 'Checking for newer work on your other devices.')
    let result
    if (snap.link.dirty) {
      try {
        result = await remote.write(base, snap.doc)
      } catch (e) {
        if (e.code !== 'sync_conflict') throw e
      }
    }
    const info = result || (await remote.read(base))
    if (info.document) validateDocument(this.catalog, info.document)
    if (info.revision < base)
      throw new Error('An older remote version was found. Studio kept this device’s work.')
    const change = await this.transaction((db) => {
      if (!db.link || db.link.hash !== snap.link.hash || db.link.revision !== base) return 'stale'
      const same = info.document?.id === db.document.id
      if (result || same) {
        db.link.dirty = !same && db.document.id !== snap.doc.id
      } else if (info.document) {
        if (db.link.dirty) return 'conflict'
        if (!this.canReceive()) return 'deferred'
        checkpoint(db, info.document)
        db.document = clone(info.document)
      }
      db.link.revision = info.revision
      db.link.lastSync = info.updated || stamp()
      return info.document && !same ? 'changed' : 'saved'
    }, true)
    if (change === 'conflict') {
      this.problem = { remote: info, current: await this.readDocument() }
      this.show(
        'conflict',
        'Choose a copy',
        'Two devices changed the same workspace while apart. Sync paused so you can compare both copies.',
      )
      return false
    }
    if (change === 'stale') return false
    if (change === 'deferred') {
      this.show(
        'pending',
        'Update waiting',
        'Finish the current edit to receive changes from another device.',
      )
      if (this.auto) this.timer = setTimeout(() => this.sync(), 8000)
      return false
    }
    if (change === 'changed') this.onRemote()
    if (!this.db.link.dirty) this.synced()
    return true
  }
  async resolve(which) {
    if (!this.problem || !['local', 'remote'].includes(which))
      throw new Error('Check both versions before continuing.')
    const { current, remote } = this.problem
    if (!remote.document) throw new Error('The other copy is unavailable.')
    await this.transaction((db) => {
      if (
        db.document.id !== current.id ||
        db.link?.hash !== this.vault.keys.hash ||
        db.link.revision >= remote.revision
      )
        throw conflict()
      db.previous = clone(which === 'local' ? remote.document : db.document)
      if (which === 'remote') db.document = clone(remote.document)
      db.link.revision = remote.revision
      db.link.lastSync = remote.updated
      db.link.dirty = which === 'local'
    }, true)
    this.problem = null
    if (which === 'remote') this.onRemote()
    return this.sync()
  }
}
