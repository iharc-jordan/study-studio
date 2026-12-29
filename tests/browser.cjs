// Real click-through tests with isolated profiles and no account access.
// Run from the repository root after generating the offline bundle.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { chromium } = require('playwright')
const root = path.resolve(__dirname, '../web')
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const server = http.createServer((req, res) => {
  const file = path.resolve(root, req.url.split('?')[0].slice(1) || 'index.html')
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
    return res.writeHead(404).end()
  res.setHeader('Content-Type', types[path.extname(file)] || 'text/plain')
  res.end(fs.readFileSync(file))
})
const errors = []
let browser, url
async function open(context) {
  const p = await context.newPage()
  p.setDefaultTimeout(11000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForSelector('main')
  return p
}
function button(p, a, v = '') {
  return p.locator(`button[data-act="${a}"]${v ? '[data-val="' + v + '"]' : ''}:visible`).first()
}
const action = (p, a, v) => button(p, a, v).click()
const draftSaved = (p) => p.locator('#draftstatus').filter({ hasText: 'Draft saved' }).waitFor()
async function fits(p) {
  const width = await p.evaluate(async () => {
    await document.fonts.ready
    return document.documentElement.scrollWidth - window.innerWidth
  })
  assert(width <= 1, `${await p.title()} overflows by ${width}px`)
}
async function study(context) {
  const p = await open(context)
  const dialog = p.locator('dialog[open]')
  for (const width of [320, 375, 430, 768, 1024, 1440, 390]) {
    await p.setViewportSize({ width, height: 844 })
    await fits(p)
    assert.equal(await p.locator('.tabbar').isVisible(), width <= 990)
  }
  await action(p, 'begin', 'ES01')
  const answer = p.locator('#answer')
  await answer.fill('Cmo')
  await answer.evaluate((el) => el.setSelectionRange(1, 1))
  await action(p, 'accent', 'ó')
  assert.equal(await answer.inputValue(), 'Cómo')
  await answer.fill('¿Es para aquí?')
  await draftSaved(p)
  await p.reload()
  assert.equal(await answer.inputValue(), '¿Es para aquí?')
  await action(p, 'pause')
  await action(p, 'resume')
  assert.equal(await answer.inputValue(), '¿Es para aquí?')
  await action(p, 'advance')
  await action(p, 'piece', '1')
  await action(p, 'drop', '1')
  await action(p, 'advance')
  await action(p, 'transcript')
  await answer.fill('Para llevar, por favor.')
  await draftSaved(p)
  await p.reload()
  await p.waitForSelector('#transcript:visible')
  await action(p, 'advance')
  await p.getByText('Review your reasoning', { exact: true }).waitFor()
  await action(p, 'advance')
  await p.waitForSelector('[data-act=pass]')
  assert.equal(await p.locator('.tutor').count(), 0)
  assert.equal(await p.locator('[data-act=rate]').count(), 0)
  await answer.fill('Dos tacos de pollo para aquí, por favor.')
  await action(p, 'advance')
  await p.locator('#toast.open').filter({ hasText: 'confidence' }).waitFor()
  await p.locator('label.radio').nth(1).click()
  await action(p, 'advance')
  await action(p, 'rate', 'met')
  await p.getByText('Saved comparison', { exact: true }).waitFor()
  await action(p, 'pause')
  await p.waitForSelector('body[data-section=progress]')
  await fits(p)
  await action(p, 'note')
  const markup = '<b>Only text</b>  ·  México'
  await dialog.locator('#ntext').fill(markup)
  await action(dialog, 'savenote')
  await p.getByText(markup, { exact: true }).first().waitFor({ state: 'attached' })
  assert.equal(await p.locator('.note b:has-text("Only text")').count(), 0)
  await p.fill('#log-search', 'mexico')
  assert.equal(await p.locator('.note').count(), 1)
  await p.fill('#log-search', '')
  await action(p, 'note')
  await dialog.locator('#ntext').fill('Second note')
  await action(dialog, 'savenote')
  await action(p, 'editNote')
  await dialog.locator('#ntext').fill('Revised note')
  await action(dialog, 'savenote')
  await p.locator('.note:has-text("Revised note")').waitFor()
  await action(p, 'removeNote')
  await action(dialog, 'deleteNote')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await p.locator('.note').count(), 1)
  await action(p, 'go', 'progress/history')
  await p.locator('#log-kind').selectOption('lesson')
  await p.locator('#log-body button').first().waitFor()
  await action(p, 'go', 'courses')
  await action(p, 'go', 'es')
  await p.locator('#unitsearch').fill('TAQUERIA')
  assert.equal(await p.locator('.unitgroup:visible button:visible').count(), 1)
  await p.locator('#unitsearch').fill('no match here 526')
  await p.waitForSelector('#no-units')
  await action(p, 'go', 'today')
  await action(p, 'begin', 'academy')
  await p.waitForSelector('#memory')
  await fits(p)
  assert.equal(await p.locator('.tutor').count(), 0)
  const heading = await p.locator('.lesson h2').first().innerText()
  await answer.fill('Initial recollection')
  await p.locator('label.radio').first().click()
  await draftSaved(p)
  await action(p, 'pause')
  await p.locator('article.fire [data-act=resume]').click()
  assert.equal(await answer.inputValue(), 'Initial recollection')
  assert(await p.locator('[name=confidence]').first().isChecked())
  await action(p, 'baseline', 'answer')
  await p.waitForFunction((text) => document.querySelector('.lesson h2')?.innerText !== text, heading)
  await action(p, 'deferDialog')
  await dialog.locator('#deferReason').fill('Check the exact terminology.')
  await action(dialog, 'baseline', 'defer')
  await dialog.waitFor({ state: 'hidden' })
  await action(p, 'pause')
  await action(p, 'go', 'practice')
  await p.locator('[data-practice="open-0"]').click()
  await p.locator('[data-practice="pick-0"]').click()
  await p.locator('[data-practice="advance"]').click()
  await fits(p)
  await p.locator('[data-practice="practice"]').first().click()
  await action(p, 'settings')
  await action(dialog, 'appearance')
  await dialog.locator('#profile-name').fill('Test learner')
  await dialog.locator('#theme').selectOption('dark')
  await dialog.locator('#reading').selectOption('largest')
  await action(dialog, 'preferences')
  await p.waitForSelector('html[data-theme=dark][data-reading=largest]')
  await action(p, 'go', 'today')
  await p.getByRole('heading', { name: /Test learner/ }).waitFor()
  await p.reload()
  await p.waitForSelector('html[data-theme=dark][data-reading=largest]')
  await action(p, 'note')
  assert.equal(await dialog.locator('textarea').evaluate((e) => getComputedStyle(e).fontSize), '22px')
  await action(dialog, 'close')
  await action(p, 'syncPanel')
  const downloading = p.waitForEvent('download')
  await action(dialog, 'backup')
  const download = await downloading
  const file = await download.path()
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(record.record.notes.at(-1).text, markup)
  assert.equal(record.record.runs.length, 2)
  assert.equal(record.record.runs.find((r) => r.mode === 'lesson').record.rating, 'met')
  assert(!('link' in record))
  assert(!('settings' in record))
  async function choose(input) {
    const opening = p.waitForEvent('filechooser')
    await action(dialog, 'restore')
    await (await opening).setFiles(input)
  }
  await choose({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await dialog.locator('.modal-feedback.open').waitFor()
  assert.equal(await dialog.locator('[data-act=applyBackup]').count(), 0)
  await choose(file)
  await action(dialog, 'applyBackup')
  await p.locator('dialog').waitFor({ state: 'hidden' })
  await action(p, 'settings')
  await action(dialog, 'library')
  await p.waitForSelector('#booksearch')
  await p.fill('#booksearch', 'no such title 5910')
  assert.equal(await p.locator('#sourcecards .source').count(), 0)
  await fits(p)
  console.log(
    'Responsive layout, drafts, complete Spanish lesson, fire baseline, scenes, notes, settings and file transfer passed.',
  )
  await context.close()
}

async function windows(context) {
  const a = await open(context)
  await action(a, 'begin', 'ES01')
  await a.waitForSelector('#answer')
  const b = await open(context)
  await b.locator('.resume button').first().click()
  await b.waitForSelector('#answer')
  await a.fill('#answer', 'First draft')
  await draftSaved(a)
  await b.fill('#answer', 'Stale draft')
  await b.waitForSelector('dialog[open]')
  assert.equal(await b.locator('dialog textarea').inputValue(), 'Stale draft')
  assert.equal(await b.locator('#answer').inputValue(), 'First draft')
  await context.close()
  console.log('A stale window keeps a recoverable draft.')
}

async function offline(context) {
  const p = await open(context)
  const ready = await p.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 12000)),
    ]),
  )
  assert(ready, 'Service worker failed to finish its initial install')
  await context.setOffline(true)
  assert((await p.reload()).fromServiceWorker(), 'Offline handoff failed')
  await action(p, 'begin', 'ES01')
  await p.fill('#answer', 'Studying offline')
  await draftSaved(p)
  await p.reload()
  assert.equal(await p.locator('#answer').inputValue(), 'Studying offline')
  await context.close()
  console.log('Offline reload, local editing and restart passed.')
}

async function devices() {
  // An intercept-only synthetic server. Exercise browser fetch binding, client
  // encryption, a second browser and restored notes without a real database.
  const row = { revision: 0, updated_at: new Date().toISOString() }
  const a = await browser.newContext({ serviceWorkers: 'block' })
  const b = await browser.newContext({ serviceWorkers: 'block' })
  let proof
  for (const ctx of [a, b])
    await ctx.route(/^https:\/\//, async (route) => {
      const req = route.request()
      const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'OPTIONS, GET, PATCH',
        'Access-Control-Allow-Headers': 'apikey, content-type, prefer, x-studio-proof',
      }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
      const check = req.headers()['x-studio-proof']
      proof ??= check
      if (!proof || check !== proof || !req.url().includes('/rest/v1/study_records?')) return route.abort()
      if (req.method() === 'PATCH') {
        const patch = req.postDataJSON()
        if (patch.revision !== row.revision + 1) return route.fulfill({ headers, json: [] })
        Object.assign(row, patch)
      }
      await route.fulfill({
        headers,
        json: [req.url().includes('payload') ? row : { revision: row.revision, updated_at: row.updated_at }],
      })
    })
  const p = await open(a)
  const code = await p.evaluate(async () => (await import('./vault.mjs')).newCode())
  async function pair(p) {
    await action(p, 'pair')
    await p.fill('#pairing', code)
    await action(p, 'pairPreview')
    await action(p, 'connect')
    await p.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor()
  }
  await pair(p)
  await action(p, 'syncPanel')
  await action(p.locator('dialog'), 'pairCode')
  await p.waitForSelector('.pair-qr path')
  assert.equal((await p.locator('.code').innerText()).replaceAll(' ', ''), code)
  await action(p.locator('dialog'), 'close')
  await p.waitForSelector('dialog .code', { state: 'detached' })
  await action(p, 'begin', 'ES01')
  await p.locator('#answer').fill('Across devices')
  await draftSaved(p)
  await p.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor()
  assert.match(row.payload, /^v1\./)
  assert(!row.payload.includes('Across devices') && !row.payload.includes(code))
  const q = await open(b)
  await pair(q)
  await q.locator('.resume button').first().click()
  assert.equal(await q.locator('#answer').inputValue(), 'Across devices')
  await action(p, 'pause')
  await action(p, 'note')
  await p.fill('#ntext', 'Incoming notebook change')
  await action(p.locator('dialog'), 'savenote')
  await p.locator('dialog[open]').waitFor({ state: 'hidden' })
  await p.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor()
  // Enter an answer after the other device's note commits but before the
  // asynchronous write acknowledgment. Neither edit may replace the other.
  await q.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete')
    const put = IDBObjectStore.prototype.put
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...descriptor,
      set(handler) {
        descriptor.set.call(this, function (e) {
          if (this.holdForTest) {
            const answer = document.querySelector('#answer')
            answer.value = 'Editing during sync'
            answer.dispatchEvent(new Event('input', { bubbles: true }))
            window.didEdit = true
            setTimeout(() => handler.call(this, e), 160)
          } else handler.call(this, e)
        })
      },
    })
    IDBObjectStore.prototype.put = function (row, key) {
      if (key === 'progress' && !window.didEdit && row.value.includes('Incoming notebook change')) {
        this.transaction.holdForTest = true
      }
      return put.call(this, row, key)
    }
    window.dispatchEvent(new Event('online'))
  })
  await q.waitForFunction(() => window.didEdit)
  await draftSaved(q)
  await q.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor()
  await q.reload()
  assert.equal(await q.locator('#answer').inputValue(), 'Editing during sync')
  await action(q, 'pause')
  await action(q, 'go', 'progress')
  await action(q, 'go', 'progress/notebook')
  await q.locator('.note:has-text("Incoming notebook change")').waitFor()
  await a.close()
  await b.close()
  console.log('Encrypted sync and device pairing passed.')
}
async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined, headless: true })
  await study(await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }))
  await windows(await browser.newContext({ serviceWorkers: 'block' }))
  await devices()
  await offline(await browser.newContext())
  assert.deepEqual(errors, [])
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await browser?.close()
    server.close()
  })
