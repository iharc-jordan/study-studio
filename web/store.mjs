import { request, createRecord, validateCatalog, validateRecord } from './core/engine.mjs'
import { keysFor, normalizeCode, Vault } from './vault.mjs'
import { backupLimit, checkedBackupText, conflict, native, utf8Size } from './platform.mjs'

const revisionId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
const stamp = () => new Date().toISOString()
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const clone = (value) => JSON.parse(JSON.stringify(value))
const noChanges = new Set(['state', 'view', 'audio', 'context'])
const timingOnly = new Set(['touch', 'pause'])
const initialSettings = { theme: 'system', speed: 1, reading: 'regular', connectedOnce: false }
const sizes = ['regular', 'large', 'largest']
// The progress row and the pairing code have separate stores. Only the short
// local commit needs exclusion across windows. Never hold the lock over a fetch.
let pairSerial = Promise.resolve()
async function pairingLock(apply) {
  let entered = false
  if (!native && globalThis.location?.protocol !== 'studio:') {
    try {
      const locks = globalThis.navigator?.locks
      if (locks)
        return await locks.request('study-studio-pairing-v1', () => {
          entered = true
          return apply()
        })
    } catch (e) {
      // Some origins expose the API but deny access. Never repeat a failed commit.
      if (entered) throw e
    }
  }
  const pending = pairSerial.then(apply)
  pairSerial = pending.catch(() => {})
  return pending
}
const sameSession = (a, b) => a?.pairingVersion === b?.pairingVersion && a?.link?.hash === b?.link?.hash

// A passive clock tick doesn't change the answers. Preserve the higher clock
// on each shared run and day without double counting overlapping study time.
// A restored workspace can omit runs, so never resurrect an absent lesson.
function mergeTiming(target, source) {
  const runs = new Map(source.record.runs.map((run) => [run.id, run]))
  const courses = new Set()
  let changed = false
  function increase(item, key, value) {
    if (value > item[key]) {
      item[key] = value
      changed = true
    }
  }
  for (const run of target.record.runs) {
    const other = runs.get(run.id)
    if (!other || run.unit !== other.unit || run.mode !== other.mode || run.started !== other.started)
      continue
    courses.add(run.course)
    increase(run, 'seconds', other.seconds)
    if (!run.finished) increase(run, 'touched', other.touched)
    for (const day of other.studyDays) {
      if (!run.studyDays.includes(day)) {
        run.studyDays.push(day)
        changed = true
      }
    }
  }
  const activity = new Map(target.record.activity.map((x) => [x.day + x.course, x]))
  for (const item of source.record.activity) {
    if (!courses.has(item.course)) continue
    const entry = activity.get(item.day + item.course)
    if (entry) increase(entry, 'seconds', item.seconds)
    else {
      target.record.activity.push({ ...item })
      changed = true
    }
  }
  if (changed && Date.parse(source.savedAt) > Date.parse(target.savedAt)) target.savedAt = source.savedAt
  return changed
}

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
  if (!pristine(db.document) && !equal(db.document, doc)) db.previous = db.document
}
function checkDB(catalog, db) {
  validateDocument(catalog, db.document)
  if (db.previous) validateDocument(catalog, db.previous)
  if (
    !db.settings ||
    !['dark', 'light', 'system'].includes(db.settings.theme) ||
    ![0.8, 1, 1.15].includes(db.settings.speed) ||
    !sizes.includes(db.settings.reading ?? 'regular')
  )
    throw new Error('Check this device’s saved settings.')
  if (
    db.link &&
    (!/^[0-9a-f]{64}$/.test(db.link.hash) || !Number.isSafeInteger(db.link.revision) || db.link.revision < 0)
  )
    throw new Error('This device needs to be paired again.')
  return db
}

// Keep each saved document exportable. A previously oversized browser record
// can still be read, archived, reduced, or replaced. Count the current copy
// separately from the recovery snapshot kept during a transfer.
function serializeCommit(next, before) {
  const value = JSON.stringify(next)
  if (value.length * 3 > backupLimit) {
    const size = utf8Size(JSON.stringify(next.document))
    if (size > backupLimit && size > utf8Size(JSON.stringify(before.document))) {
      throw new Error('This change won’t fit in a 32 MiB backup. Copy your edit and save a file before reducing old notes.')
    }
  }
  return value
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
    return this
  }
  async loadPairing() {
    clearTimeout(this.timer)
    this.problem = null
    this.vault = null
    if (this.db.link) {
      try {
        const code = await this.storage.getPairing()
        if (code) {
          const keys = await keysFor(code)
          if (keys.hash === this.db.link.hash) this.vault = this.makeVault(keys)
        }
      } catch {
        // A temporarily unavailable key must not block access to local work.
      }
      if (!this.vault)
        this.show(
          'error',
          'Reconnect',
          'The pairing code is missing on this device. Enter it again to resume sync.',
        )
      else this.show('pending', 'Checking sync', 'Checking the private workspace for a newer copy.')
    } else this.show('local', 'On this device', 'Disconnected. The local record remains on this device.')
  }
  async refresh() {
    const row = await this.storage.read()
    if (this.version !== row.version) {
      const old = this.db
      this.db = row.value === null ? fresh(this.catalog) : checkDB(this.catalog, JSON.parse(row.value))
      this.version = row.version
      if (!sameSession(old, this.db) && (old || this.db.link)) await this.loadPairing()
      else if (this.problem && !this.matchesConflict(this.db, this.problem)) {
        this.problem = null
        this.show('pending', 'Checking sync', 'Another window updated the workspace.')
      }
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
          const version = await this.storage.write(this.version, serializeCommit(next, db))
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
    await this.readDocument()
    const code = await this.storage.getPairing()
    if (
      !code ||
      !this.paired ||
      normalizeCode(code) !== code ||
      (await keysFor(code)).hash !== this.db.link?.hash
    )
      throw new Error('Reconnect this device before sharing the code.')
    return code
  }
  markChanged(db, timing = false) {
    // Old local records acquire their last synced content ID on the next edit.
    if (db.link && !db.link.dirty) db.link.syncedId = this.db.document.id
    if (!timing) db.document.id = revisionId()
    db.document.savedAt = stamp()
    if (db.link) db.link.dirty = true
  }
  async api(path, body = {}) {
    path = path.replace(/^\//, '')
    const write = !noChanges.has(path),
      update = write && !timingOnly.has(path)
    let firstTick = false
    const result = await this.transaction((db) => {
      const record = db.document.record
      const run = timingOnly.has(path) ? record.runs.find((r) => r.id === body.id) : null
      const seconds = run?.seconds,
        days = run?.studyDays?.length
      const result = request(this.catalog, record, path, body)
      if (run && (run.seconds !== seconds || run.studyDays.length !== days)) {
        firstTick = !db.link?.dirty
        this.markChanged(db, true)
      }
      if (update && (!['begin', 'played'].includes(path) || !equal(this.db.document.record, record)))
        this.markChanged(db)
      return result
    }, write)
    if (update && this.db.link?.dirty) this.queue(path === 'draft' ? 1400 : 100)
    if (path === 'touch' && firstTick) this.queue(12000)
    if (path === 'pause' && this.db.link?.dirty) this.queue(10)
    return result
  }
  async preferences({ name, theme, speed, reading = this.options.reading ?? 'regular' }) {
    if (
      !['system', 'dark', 'light'].includes(theme) ||
      ![0.8, 1, 1.15].includes(speed) ||
      !sizes.includes(reading) ||
      typeof name !== 'string' ||
      name.trim().length > 32
    )
      throw new Error('Check the name and app preferences.')
    let edited = false
    await this.transaction((db) => {
      db.settings = { ...db.settings, theme, speed, reading }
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
      return JSON.stringify(doc)
    })
  }
  async preview(text) {
    checkedBackupText(text)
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
    const preview = await this.transaction((db) => ({
      current: clone(db.document),
      pairingVersion: db.pairingVersion,
      link: clone(db.link),
    }))
    const vault = this.makeVault(await keysFor(code))
    if (preview.link && preview.link.hash !== vault.keys.hash)
      throw new Error('Disconnect this workspace before opening a different one.')
    const remote = await vault.read()
    if (remote.document) validateDocument(this.catalog, remote.document)
    if (preview.link && remote.revision < preview.link.revision)
      throw new Error('An older remote version was found. Studio kept this device’s work.')
    await this.transaction((db) => this.checkPreview(db, preview))
    return { ...preview, vault, remote, code }
  }
  checkPreview(db, preview) {
    if (
      !sameSession(db, preview) ||
      db.link?.revision !== preview.link?.revision ||
      db.document.id !== preview.current.id
    )
      throw conflict()
  }
  async changePairing(code, check, apply) {
    return pairingLock(async () => {
      await this.transaction(check)
      const old = await this.storage.getPairing()
      await this.storage.setPairing(code)
      try {
        await this.transaction((db) => {
          check(db)
          apply(db)
          db.pairingVersion = (db.pairingVersion || 0) + 1
          db.settings.connectedOnce = true
        }, true)
      } catch (e) {
        await this.storage.setPairing(old || null)
        throw e
      }
    })
  }
  async connect(preview) {
    const { vault, remote, code } = preview
    if (this.synchronizing) await this.synchronizing
    if (remote.document) validateDocument(this.catalog, remote.document)
    await this.changePairing(
      code,
      (db) => this.checkPreview(db, preview),
      (db) => {
        // Replacing a missing pairing code should never roll back offline edits.
        if (db.link?.dirty) return
        if (remote.document) {
          checkpoint(db, remote.document)
          db.document = clone(remote.document)
        }
        db.link = {
          hash: vault.keys.hash,
          revision: remote.revision,
          syncedId: remote.document?.id || null,
          dirty: !remote.document,
          lastSync: remote.updated || null,
        }
      },
    )
    this.vault = vault
    this.problem = null
    if (this.db.link.dirty) this.queue(10)
    else this.synced()
  }
  async disconnect() {
    const session = this.db
    clearTimeout(this.timer)
    if (this.synchronizing) await this.synchronizing
    await this.changePairing(
      null,
      (db) => {
        if (!sameSession(db, session)) throw conflict()
      },
      (db) => {
        db.link = null
      },
    )
    await this.loadPairing()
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
    if (!this.paired) return Promise.resolve(false)
    clearTimeout(this.timer)
    this.synchronizing = this.reconcile()
      .then((done) => {
        if (done && this.paired && this.db.link.dirty && !this.problem) this.queue()
        return done
      })
      .catch((e) => {
        if (!this.paired) return false
        this.show('error', e.code === 'network' ? 'Offline' : 'Check sync', e.message)
        if (e.code === 'network' && this.auto) {
          clearTimeout(this.timer)
          this.timer = setTimeout(() => this.sync(), Math.min(120000, 4000 * 2 ** this.attempts++))
        }
        return false
      })
      .finally(() => {
        this.synchronizing = null
      })
    return this.synchronizing
  }
  async reconcile(retry = true) {
    const snap = await this.transaction((db) => ({
      pairingVersion: db.pairingVersion,
      link: clone(db.link),
      doc: clone(db.document),
    }))
    const remote = this.vault
    if (this.problem || !snap.link || !remote || remote.keys.hash !== snap.link.hash) return false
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
      if (!sameSession(db, snap) || db.link.revision !== base) return 'stale'
      let changed = false
      if (result) {
        db.link.syncedId = snap.doc.id
        db.link.dirty = !equal(db.document, snap.doc)
      } else if (info.document) {
        const incoming = info.document
        const same = incoming.id === db.document.id
        const localEdit = db.link.dirty && db.document.id !== db.link.syncedId
        changed = !same && incoming.id !== db.link.syncedId && incoming.id !== snap.doc.id
        if (changed && localEdit)
          return {
            remote: info,
            current: clone(db.document),
            pairingVersion: db.pairingVersion,
            link: clone(db.link),
          }
        if (changed && !this.canReceive()) return 'deferred'
        if (localEdit && !same) {
          // Only passive time advanced remotely while this device was editing.
          mergeTiming(db.document, incoming)
        } else {
          if (changed) checkpoint(db, incoming)
          const next = clone(incoming)
          db.link.dirty = db.link.dirty && mergeTiming(next, db.document)
          db.document = next
        }
        db.link.syncedId = incoming.id
      }
      db.link.revision = info.revision
      db.link.lastSync = info.updated || stamp()
      return changed ? 'changed' : 'saved'
    }, true)
    if (change.remote) {
      this.problem = change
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
    if (this.db.link?.dirty && retry) return this.reconcile(false)
    if (this.paired && !this.db.link.dirty) this.synced()
    return true
  }
  matchesConflict(db, problem) {
    return (
      sameSession(db, problem) &&
      db.link?.dirty &&
      db.link.revision === problem.link.revision &&
      db.link.revision < problem.remote.revision
    )
  }
  async comparison() {
    const snapshot = await this.transaction((db) => {
      if (!this.problem || !this.matchesConflict(db, this.problem)) return null
      this.problem = { ...this.problem, current: clone(db.document), needsReview: false }
      return this.problem
    })
    if (snapshot) return snapshot
    if (this.paired) await this.sync()
    return this.problem
  }
  async resolve(which) {
    if (!this.problem) throw conflict()
    if (!['local', 'remote'].includes(which)) throw new Error('Check both versions before continuing.')
    const problem = this.problem
    const { current, remote } = problem
    if (!remote.document) throw new Error('The other copy is unavailable.')
    const check = (db) => {
      if (
        this.problem !== problem ||
        problem.needsReview ||
        !this.paired ||
        !this.matchesConflict(db, problem) ||
        db.document.id !== current.id
      )
        throw conflict()
    }
    await this.transaction(check)
    const latest = await this.vault.read(remote.revision)
    if (latest.revision !== remote.revision) {
      if (latest.revision > remote.revision && latest.document && this.problem === problem) {
        validateDocument(this.catalog, latest.document)
        this.problem = { ...problem, remote: latest, needsReview: true }
      }
      throw conflict()
    }
    await this.transaction((db) => {
      check(db)
      db.previous = clone(which === 'local' ? remote.document : db.document)
      if (which === 'remote') db.document = clone(remote.document)
      db.link.revision = remote.revision
      db.link.syncedId = remote.document.id
      db.link.lastSync = remote.updated
      db.link.dirty = which === 'local'
    }, true)
    this.problem = null
    if (which === 'remote') this.onRemote()
    return this.sync()
  }
}
