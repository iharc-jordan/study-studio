import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Exercise a generated worker with a tiny, disposable release. This is separate
// from checking the committed manifest against the real deployment assets.
const sandbox = mkdtempDisposableSync(join(tmpdir(), 'study-studio-worker-'))
after(() => sandbox.remove())
const web = join(sandbox.path, 'web')
const generator = join(sandbox.path, 'scripts', 'precache.mjs')
mkdirSync(join(sandbox.path, 'scripts'))
mkdirSync(join(web, 'data'), { recursive: true })
copyFileSync(new URL('../scripts/precache.mjs', import.meta.url), generator)
const files = new Map([
  ['./', '<main>Example app</main>'],
  ['./app.mjs', 'export const example = true'],
  ['./data/catalog.json', '{}'],
  ['./icon.png', Buffer.from([137, 80, 78, 71])]
])
for (const [url, bytes] of files) writeFileSync(join(web, url === './' ? 'index.html' : url), bytes)
writeFileSync(join(web, 'example-LICENSE.txt'), 'License')
function generate(...args) {
  execFileSync(process.execPath, [generator, ...args], { cwd: sandbox.path, stdio: 'pipe' })
}
generate()

const scope = 'https://example.invalid/apps/studio/'
const absolute = path => new URL(path, scope).href
const prefix = 'study-studio:' + encodeURIComponent(scope) + ':'
const listeners = new Map()
const storage = new Map()
const requests = []
const network = new Map()
let failedWrite = false
globalThis.self = {
  registration: { scope }, crypto,
  addEventListener(name, handler) { listeners.set(name, handler) },
  caches: {
    async keys() { return [...storage.keys()] },
    async delete(name) { return storage.delete(name) },
    async open(name) {
      if (!storage.has(name)) storage.set(name, new Map())
      const bucket = storage.get(name)
      return {
        async put(url, response) {
          if (failedWrite) throw new Error('No space')
          bucket.set(url, response)
        },
        async match(url) { return bucket.get(url)?.clone() }
      }
    }
  },
  async fetch(url, options) {
    if (typeof url !== 'string') return new Response('Network fallback')
    requests.push({ url, options })
    const entry = network.get(url)
    if (!entry) throw new Error('Missing file')
    const response = new Response(entry.bytes, { headers: entry.headers })
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
}
await import(pathToFileURL(join(web, 'sw.js')).href)
after(() => { delete globalThis.self })

beforeEach(() => {
  failedWrite = false
  requests.length = 0
  storage.clear()
  network.clear()
  for (const [path, bytes] of files) {
    network.set(absolute(path), { bytes, headers: {
      'Content-Type': 'text/plain',
      'Content-Security-Policy': "script-src 'self'",
      'X-Session': 'should never be cached'
    } })
  }
})

function emit(event, request) {
  let response
  const capture = value => { response = value }
  listeners.get(event)({ request, respondWith: capture, waitUntil: capture })
  return response
}

function get(url, mode = 'cors', headers = {}, method = 'GET') {
  return emit('fetch', { url: absolute(url), method, mode, headers: new Headers(headers) })
}

test('generation is deterministic, checks freshness and rejects an unexpected data file', () => {
  const target = join(web, 'sw.js')
  const initial = readFileSync(target, 'utf8')
  generate()
  generate('--check')
  assert.equal(readFileSync(target, 'utf8'), initial)
  writeFileSync(join(web, 'app.mjs'), 'export const example = false')
  assert.throws(() => generate('--check'))
  assert.equal(readFileSync(target, 'utf8'), initial)
  generate()
  const update = readFileSync(target, 'utf8')
  assert.notEqual(update.match(/const version = '(\w+)'/)[1], initial.match(/const version = '(\w+)'/)[1])
  writeFileSync(join(web, 'unexpected.json'), '{}')
  assert.throws(() => generate())
  assert.equal(readFileSync(target, 'utf8'), update)
})

test('installation only caches relative, verified public assets without cookies or personal headers', async () => {
  await emit('install')
  assert.deepEqual(requests.map(r => r.url).sort(), [...files.keys()].map(absolute).sort())
  for (const { options } of requests) {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.referrerPolicy, 'no-referrer')
  }
  assert.equal(storage.size, 1)
  const [name, bucket] = [...storage][0]
  assert.ok(name.startsWith(prefix))
  assert.equal(bucket.size, files.size)
  for (const [url, response] of bucket) {
    assert.equal(response.headers.get('x-session'), null)
    assert.equal(response.headers.get('content-security-policy'), "script-src 'self'")
    const expected = [...files].find(([path]) => absolute(path) === url)[1]
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(expected))
  }
})

test('only the scoped app entry and exact static URLs receive offline responses', async () => {
  await emit('install')
  network.clear()
  for (const link of ['./', './#review', './index.html']) {
    assert.equal(await (await get(link, 'navigate')).text(), files.get('./'))
  }
  assert.equal(await (await get('./app.mjs')).text(), files.get('./app.mjs'))
  for (const target of ['../', '/other/', './settings', './?pair=example', './data/catalog.json',
    './desktop/bootstrap', './auth', 'https://example.invalid/', 'https://another.invalid/apps/studio/']) {
    assert.equal(get(target, 'navigate'), undefined)
  }
  for (const target of ['./', './app.mjs?v=1', './sw.js', '../app.mjs', './example-LICENSE.txt',
    './desktop/chat', 'https://another.invalid/apps/studio/app.mjs']) {
    assert.equal(get(target), undefined)
  }
  for (const key of ['Authorization', 'ApiKey', 'X-Studio', 'X-Studio-Proof', 'Range']) {
    assert.equal(get('./app.mjs', 'cors', { [key]: 'example' }), undefined)
  }
  for (const method of ['POST', 'PATCH', 'DELETE', 'HEAD']) {
    assert.equal(get('./app.mjs', 'cors', {}, method), undefined)
  }
  assert.equal(requests.length, files.size)
})

test('a failed release cannot remove a working cache or store a login page', async () => {
  const old = prefix + 'old'
  storage.set(old, new Map())
  const root = network.get(scope)
  network.set(scope, { ...root, bytes: '<main>Sign in</main>' })
  await assert.rejects(emit('install'))
  network.set(scope, { ...root, headers: { 'Cache-Control': 'private, no-cache' } })
  await assert.rejects(emit('install'))
  network.set(scope, root)
  failedWrite = true
  await assert.rejects(emit('install'))
  assert.deepEqual([...storage.keys()], [old])
})

test('old caches remain until activation and other projects sharing the host are untouched', async () => {
  const old = prefix + 'old', other = 'study-studio:' + encodeURIComponent(absolute('../')) + ':older'
  storage.set(old, new Map())
  storage.set(other, new Map())
  await emit('install')
  assert.equal(storage.size, 3)
  assert.ok(storage.has(old))
  await emit('activate')
  assert.equal(storage.size, 2)
  assert.ok(!storage.has(old) && storage.has(other))
  const current = [...storage.values()].find(cache => cache.size)
  current.delete(absolute('./app.mjs'))
  assert.equal(await (await get('./app.mjs')).text(), 'Network fallback')
  assert.ok(!current.has(absolute('./app.mjs')))
})
