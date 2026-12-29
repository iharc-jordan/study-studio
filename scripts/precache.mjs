// Generate a deterministic classic service worker. Only reviewed, self-hosted
// web assets belong here. A local progress backup must never become an asset.
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../web/', import.meta.url))
const output = join(root, 'sw.js')
const hash = data => createHash('sha256').update(data).digest('hex')
const runtime = /\.(?:js|mjs|css|webmanifest|svg|png|ico|webp|jpe?g|woff2?|ttf|wav|mp3|m4a|aac)$/i

async function collect(directory, prefix = '') {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name
    const path = join(directory, entry.name)
    if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(entry.name) || entry.isSymbolicLink()) {
      throw new Error('Keep hidden files, symbolic links and nonstandard paths out of web/.')
    }
    if (entry.isDirectory()) {
      files.push(...await collect(path, relative + '/'))
      continue
    }
    if (!entry.isFile()) throw new Error('Only regular files belong in the web bundle.')
    if (relative === 'sw.js' || /(?:^|-)licen[cs]e\.txt$/i.test(entry.name)) continue
    if (relative !== 'index.html' && relative !== 'data/catalog.json' && !runtime.test(relative)) {
      throw new Error('Unexpected file in web/. Move private files outside the app before building.')
    }
    // The directory is the canonical launch URL. Some hosts redirect /index.html.
    const url = relative === 'index.html' ? './' : './' + relative
    files.push([url, hash(await readFile(path))])
  }
  return files
}

// The first open tab isn't yet controlled by the worker. It can also outlive
// its loopback server on Windows. Keep all three pictures in the document,
// including the favicon that Chromium can fetch again on every route change.
const args = process.argv.slice(2)
if (args.length > 1 || (args.length && args[0] !== '--check')) {
  console.error('Usage: node scripts/precache.mjs [--check]')
  process.exit(2)
}
// Validate all paths, including the source images, before changing the entry page.
const files = await collect(root)
const indexFile = join(root, 'index.html')
const indexSource = await readFile(indexFile, 'utf8')
if (indexSource.includes('data-art=')) {
  let next = indexSource
  for (const name of ['mark', 'playa', 'fire']) {
    const bytes = await readFile(join(root, name + '.svg'))
    const src = 'data:image/svg+xml;base64,' + bytes.toString('base64')
    const field = new RegExp('(data-art="' + name + '" (?:href|content|src)=")[^"]*"', 'g')
    if (next.match(field)?.length !== (name === 'mark' ? 2 : 1)) {
      throw new Error('Check the artwork tags in index.html for ' + name)
    }
    next = next.replace(field, '$1' + src + '"')
  }
  if (next !== indexSource) {
    if (args.length) throw new Error('Embedded artwork changed. Run node scripts/precache.mjs.')
    await writeFile(indexFile, next)
    files.find(([url]) => url === './')[1] = hash(next)
  }
}

files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
if (files[0]?.[0] !== './') throw new Error('Missing web/index.html.')

const worker = String.raw`
// The cache name includes the exact scope. Other apps can share this host.
const scope = self.registration.scope
const prefix = 'study-studio:' + encodeURIComponent(scope) + ':'
const cacheName = prefix + version
const assets = new Map(Object.entries(manifest).map(([path, digest]) => [new URL(path, scope).href, digest]))
const index = new URL('index.html', scope).href

async function fetchAsset([url, expected]) {
  const response = await self.fetch(url, {
    method: 'GET', mode: 'same-origin', credentials: 'omit',
    cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
  })
  if (response.status !== 200 || response.redirected || response.url !== url ||
      /\bprivate\b/i.test(response.headers.get('cache-control') || '')) {
    throw new Error('Could not load a public Study Studio asset.')
  }
  const bytes = await response.arrayBuffer()
  const digest = new Uint8Array(await self.crypto.subtle.digest('SHA-256', bytes))
  const actual = Array.from(digest, n => n.toString(16).padStart(2, '0')).join('')
  if (actual !== expected) throw new Error('The hosted assets do not match this app version.')
  // Preserve the public resource's type and security policy. Drop personalized
  // server headers and transport encoding as the body is already decoded.
  const headers = new Headers()
  for (const name of [
    'content-type', 'content-security-policy', 'permissions-policy', 'referrer-policy',
    'x-frame-options', 'x-content-type-options', 'cross-origin-opener-policy',
    'cross-origin-resource-policy', 'cross-origin-embedder-policy'
  ]) {
    if (response.headers.has(name)) headers.set(name, response.headers.get(name))
  }
  return [url, new Response(bytes, { headers })]
}

async function install() {
  // Fetch and verify the entire release before touching Cache Storage. A
  // redirect, a sign-in page or half-published files leave the old app intact.
  const release = await Promise.all(Array.from(assets, fetchAsset))
  const cache = await self.caches.open(cacheName)
  try {
    await Promise.all(release.map(([url, response]) => cache.put(url, response)))
  } catch (error) {
    await self.caches.delete(cacheName)
    throw error
  }
}

async function activate() {
  const names = await self.caches.keys()
  await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
    .map(name => self.caches.delete(name)))
}

// Use the browser's normal waiting lifecycle so an older open window keeps
// the matching scripts, catalog and styles until that window closes.
self.addEventListener('install', event => event.waitUntil(install()))
self.addEventListener('activate', event => event.waitUntil(activate()))

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || ['authorization', 'apikey', 'x-studio', 'x-studio-proof', 'range']
      .some(name => request.headers.has(name))) return
  const url = new URL(request.url)
  url.hash = ''
  const document = request.mode === 'navigate'
  const target = document && url.href === index ? scope : url.href
  // Exact URLs only, including the scope path. Do not intercept queries,
  // account endpoints, foreign hosts, downloads or unrelated navigations.
  if (!assets.has(target) || document !== (target === scope)) return
  event.respondWith(self.caches.open(cacheName).then(cache => cache.match(target))
    .catch(() => undefined).then(saved => saved || self.fetch(request)))
})
`

const manifest = JSON.stringify(Object.fromEntries(files), null, 2)
const version = hash(manifest + worker)
const source = [
  '// Generated by node scripts/precache.mjs. Edit the generator, then rebuild.',
  "'use strict'",
  "const version = '" + version + "'",
  'const manifest = ' + manifest,
  worker
].join('\n')

if (!args.length) {
  await writeFile(output, source)
  console.log('Generated web/sw.js with ' + files.length + ' public assets.')
} else {
  const existing = await readFile(output, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (source !== existing) {
    console.error('Offline assets changed. Run node scripts/precache.mjs and commit the updated web/sw.js.')
    process.exitCode = 1
  } else {
    console.log('Offline manifest matches all ' + files.length + ' assets.')
  }
}
