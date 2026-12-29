// Store one encrypted study record per pre-provisioned workspace. A project’s
// publishable key identifies the service. Only a private pairing code unlocks a row.
// Codes are random (130 bits), never chosen as passwords or included in URLs.
import { native, system } from './platform.mjs'

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const utf8 = new TextEncoder()
const bytes = (v) => new Uint8Array(v)
const hex = (raw) => Array.from(bytes(raw), (n) => n.toString(16).padStart(2, '0')).join('')
const context = 'Study Studio vault / 1'
const configured = {
  base: 'https://cedvrkjawyhcuawtajsh.supabase.co',
  publishable: 'sb_publishable_kKjei8p8SZprkHgA94bi7A_bNdMslcn',
}
// A custom WKWebView origin may lack subtle and cannot rely on CORS. Only
// the workspace hash is enumerable. The native bridge derives its own proof.
const nativeCodes = new WeakMap()
const full = 'The sync copy has reached its limit. Save a file backup to keep your full record.'

export function newCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(26)), (n) => alphabet[n & 31]).join('')
}
export function normalizeCode(input) {
  const code = String(input ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  if (code.length !== 26 || ![...code].every((x) => alphabet.includes(x))) {
    throw new Error('Enter the 26 characters from the other device. Spaces and dashes are optional.')
  }
  return code
}
export function displayCode(code) {
  return normalizeCode(code)
    .match(/.{1,5}/g)
    .join(' ')
    .replace(/ (.)$/, '$1')
}
function encode(raw) {
  const data = bytes(raw)
  let result = ''
  for (let i = 0; i < data.length; i += 16384) result += String.fromCharCode(...data.subarray(i, i + 16384))
  return btoa(result)
}
function decode(data) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
}
export async function keysFor(input) {
  if (native) {
    const code = normalizeCode(input)
    const { hash } = await system('vaultKeys', { code })
    const keys = Object.freeze({ hash })
    nativeCodes.set(keys, code)
    return keys
  }
  if (!globalThis.crypto?.subtle)
    throw new Error('Use the installed app or open Studio over HTTPS to connect a device.')
  const root = await crypto.subtle.importKey('raw', utf8.encode(normalizeCode(input)), 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ])
  const label = (kind) => ({
    name: 'HKDF',
    salt: utf8.encode(context),
    hash: 'SHA-256',
    info: utf8.encode(kind),
  })
  const key = await crypto.subtle.deriveKey(
    label('encrypted progress'),
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  const proof = hex(await crypto.subtle.deriveBits(label('access'), root, 256))
  const hash = hex(await crypto.subtle.digest('SHA-256', utf8.encode(proof)))
  return { key, proof, hash }
}
function cipher(iv, revision, hash) {
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw new Error('Check the sync version before continuing.')
  return {
    name: 'AES-GCM',
    iv,
    additionalData: utf8.encode([context, revision, hash].join('/')),
    tagLength: 128,
  }
}
export async function seal(keys, value, revision) {
  if (native) {
    try {
      const result = await system('vaultSeal', {
        code: nativeCodes.get(keys),
        value: JSON.stringify(value),
        revision,
      })
      return result.payload
    } catch (e) {
      if (e.code === 'too_large') throw new Error(full)
      throw e
    }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    cipher(iv, revision, keys.hash),
    keys.key,
    utf8.encode(JSON.stringify(value)),
  )
  const payload = 'v1.' + encode(iv) + '.' + encode(encrypted)
  if (payload.length > 8388608) throw new Error(full)
  return payload
}
export async function unseal(keys, payload, revision) {
  try {
    if (native) {
      const result = await system('vaultUnseal', { code: nativeCodes.get(keys), payload, revision })
      return JSON.parse(result.value)
    }
    const [fmt, start, data, other] = payload.split('.')
    if (fmt !== 'v1' || start.length !== 16 || !data || other !== undefined || payload.length > 8388608)
      throw new Error()
    const clear = await crypto.subtle.decrypt(
      cipher(decode(start), revision, keys.hash),
      keys.key,
      decode(data),
    )
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(clear))
  } catch {
    throw new Error('Could not verify the encrypted copy. Your saved work on this device is unchanged.')
  }
}
export class Vault {
  constructor(keys, config = configured, transport = (...args) => fetch(...args)) {
    this.keys = keys
    this.config = config
    this.transport = transport
  }
  async send(operation, body) {
    let timer
    try {
      if (native) {
        const result = await system('vaultRequest', { code: nativeCodes.get(this.keys), operation, ...body })
        return result.rows
      }
      const controller = new AbortController()
      timer = setTimeout(() => controller.abort(), 12000)
      const patch = operation === 'write'
      const path = patch
        ? 'revision,updated_at&revision=eq.' + (body.revision - 1)
        : operation === 'read'
          ? 'revision,payload,updated_at'
          : 'revision,updated_at'
      const headers = {
        apikey: this.config.publishable,
        'x-studio-proof': this.keys.proof,
        Accept: 'application/json',
      }
      if (patch)
        Object.assign(headers, { 'Content-Type': 'application/json', Prefer: 'return=representation' })
      const url = this.config.base + '/rest/v1/study_records?select=' + path
      const res = await this.transport(url, {
        method: patch ? 'PATCH' : 'GET',
        headers,
        body: patch ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      })
      if (!res.ok) throw new Error()
      return await res.json()
    } catch {
      throw Object.assign(
        new Error(
          'Sync is unavailable. Your work stays on this device. Studio will retry when you reconnect.',
        ),
        { code: 'network' },
      )
    } finally {
      clearTimeout(timer)
    }
  }
  async read(known = -1) {
    const rows = await this.send('status')
    if (!rows.length)
      throw Object.assign(
        new Error('No workspace matches this pairing code. Check the code on the other device.'),
        { code: 'pairing' },
      )
    if (rows.length !== 1 || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 0)
      throw new Error('Invalid remote version.')
    if (rows[0].revision === known || rows[0].revision === 0)
      return { revision: rows[0].revision, updated: rows[0].updated_at }
    const [row] = await this.send('read')
    if (!row) throw new Error('This workspace is no longer available.')
    return {
      revision: row.revision,
      updated: row.updated_at,
      document: await unseal(this.keys, row.payload, row.revision),
    }
  }
  async write(previous, document) {
    const revision = previous + 1
    const payload = await seal(this.keys, document, revision)
    const rows = await this.send('write', { revision, payload })
    if (rows.length !== 1 || rows[0].revision !== revision)
      throw Object.assign(
        new Error('Another device saved first. Both versions are safe. Choose which copy to keep.'),
        { code: 'sync_conflict' },
      )
    return { revision, updated: rows[0].updated_at }
  }
}
