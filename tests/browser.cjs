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
async function checkEditorFocus(answer) {
  const kept = await answer.evaluate(async (box) => {
    box.focus()
    box.setSelectionRange(1, 4)
    // The unpaired foreground recheck reads state and then the active lesson.
    // Wait for both transactions and the ensuing paint so a redraw cannot
    // sneak in after the assertion.
    const get = IDBObjectStore.prototype.get
    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('The lesson recheck did not finish')), 5000)
        let reads = 0
        IDBObjectStore.prototype.get = function (key) {
          if (key === 'progress' && this.transaction.mode === 'readonly') {
            this.transaction.addEventListener('complete', () => {
              if (++reads === 2) {
                clearTimeout(timeout)
                requestAnimationFrame(() => resolve())
              }
            })
          }
          return get.call(this, key)
        }
        window.dispatchEvent(new Event('online'))
      })
    } finally {
      IDBObjectStore.prototype.get = get
    }
    return document.activeElement === box && box.selectionStart === 1 && box.selectionEnd === 4
  })
  assert(kept, 'A local save followed by a background check replaced the focused editor')
}
async function fits(p) {
  const width = await p.evaluate(async () => {
    await document.fonts.ready
    return document.documentElement.scrollWidth - document.documentElement.clientWidth
  })
  assert(width <= 1, `${await p.title()} overflows by ${width}px`)
}
async function sidebar(context) {
  const p = await open(context)
  await p.evaluate(async () => {
    const { createDocument } = await import('./store.mjs')
    const { openStorage } = await import('./platform.mjs')
    const storage = await openStorage()
    const { version } = await storage.read()
    const catalog = await (await fetch('./data/catalog.json')).json()
    const completed = Array.from({ length: 16 }, (_, i) => 'ES' + String(i + 1).padStart(2, '0'))
    const cards = completed.map((unit) => ({ unit, due: '2020-01-01', reason: 'Space the recall' }))
    const db = {
      document: createDocument(catalog, { completed, cards }, 'Long Workspace Display Name'),
      settings: { theme: 'light', speed: 1, reading: 'regular' },
      link: null,
      previous: null,
    }
    await storage.write(version, JSON.stringify(db))
  })
  await p.reload()
  const badge = p.locator('#nav [data-val=review] small')
  await badge.waitFor()
  assert.equal(await badge.textContent(), '16')
  // A full-page screenshot can hide scrollbars. Measure the live viewport
  // with both a scrollable document and, for short windows, a scrolling sidebar.
  for (const [width, height] of [[1036, 704], [991, 520], [1180, 580], [1181, 580]]) {
    await p.setViewportSize({ width, height })
    await fits(p)
    const issues = await p.locator('#nav').evaluate((nav) => {
      const issues = []
      if (nav.scrollWidth > nav.clientWidth) issues.push('horizontal scroll')
      if (innerHeight >= 704 && nav.scrollHeight > nav.clientHeight) issues.push('vertical scroll')
      for (const button of nav.querySelectorAll('.brand, .navitem')) {
        if (button.scrollWidth > button.clientWidth) issues.push('overflow ' + button.textContent)
        const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          if (!node.textContent.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          if (range.getClientRects().length > 1) issues.push('wrapped ' + node.textContent)
        }
      }
      return issues
    })
    assert.deepEqual(issues, [], `Sidebar at ${width} × ${height}: ${issues.join(', ')}`)
    if (width === 1036) {
      await action(p, 'go', 'review')
      await p.waitForSelector('#nav [data-val=review][aria-current=page]')
      // Stress the same badge with a three-digit count in the smaller windows.
      await badge.evaluate((el) => (el.textContent = '136'))
    }
  }
  await p.locator('#nav .profile').click()
  await p.waitForSelector('dialog[open]')
  await context.close()
  console.log('Compact Windows sidebar, review count and workspace access passed.')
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
  await checkEditorFocus(answer)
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
  await checkEditorFocus(answer)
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
  await b.close()
  await action(a, 'pause')
  await action(a, 'begin', 'academy')
  await a.waitForSelector('#memory')
  const fire = await open(context)
  await fire.locator('article.fire [data-act=resume]').click()
  await fire.waitForSelector('#memory')
  await a.selectOption('#memory', '2018')
  await draftSaved(a)
  await fire.selectOption('#exposure', 'reviewed')
  await fire.locator('dialog[open]').filter({ hasText: 'reviewed something similar' }).waitFor()
  assert.equal(await fire.inputValue('#memory'), '2018')
  assert.equal(await fire.inputValue('#exposure'), 'unsure')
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
  // A first visit is still uncontrolled. Prove that the original document
  // redraws its pictures before a second navigation hands it to the worker.
  await action(p, 'go', 'practice')
  await p.waitForSelector('body[data-section=practice]')
  await action(p, 'go', 'today')
  await p.waitForSelector('.landscape img')
  assert.deepEqual(await p.evaluate(async () => {
    const images = [...document.images]
    await Promise.all(images.map((image) => image.decode()))
    return images.map((image) => image.naturalWidth)
  }), [150, 150, 300, 300])
  assert((await p.reload()).fromServiceWorker(), 'Offline handoff failed')
  await action(p, 'begin', 'ES01')
  await p.fill('#answer', 'Studying offline')
  await draftSaved(p)
  await p.reload()
  assert.equal(await p.locator('#answer').inputValue(), 'Studying offline')
  await context.close()
  console.log('Offline reload, local editing and restart passed.')
}

async function storageFailures(context) {
  const blocked = await context.newPage()
  await blocked.addInitScript(() => {
    IDBFactory.prototype.open = () => { throw new DOMException('Denied', 'SecurityError') }
  })
  await blocked.goto(url)
  await blocked.getByRole('alert').filter({ hasText: 'Allow site storage' }).waitFor()
  await blocked.close()

  const p = await open(context)
  await action(p, 'begin', 'ES01')
  const answer = p.locator('#answer')
  await answer.fill('Saved before storage filled')
  await draftSaved(p)
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (args[1] === 'progress') throw new DOMException('Full', 'QuotaExceededError')
      return put.apply(this, args)
    }
    window.freeSpace = () => { IDBObjectStore.prototype.put = put }
  })
  await answer.fill('Keep this draft')
  await p.locator('#toast.open').filter({ hasText: 'Free up space' }).waitFor()
  await action(p, 'pause')
  await p.waitForSelector('[data-act=pause]:not([aria-busy])')
  assert.equal(await answer.isEditable(), true)
  assert.equal(await answer.inputValue(), 'Keep this draft')
  await p.evaluate(() => window.freeSpace())
  await action(p, 'pause')
  await action(p, 'resume')
  assert.equal(await answer.inputValue(), 'Keep this draft')
  await context.close()
  console.log('Denied storage, unsaved drafts and retry passed.')
}

async function draftRecovery(context) {
  const p = await open(context)
  await action(p, 'begin', 'ES01')
  const answer = p.locator('#answer')
  await answer.waitFor()
  const key = 'studio-reload-draft'
  const pending = await p.evaluate((key) => {
    const box = document.querySelector('#answer')
    box.value = 'Backgrounded before autosave'
    box.dispatchEvent(new Event('input', { bubbles: true }))
    window.dispatchEvent(new Event('studio-pause'))
    return JSON.parse(sessionStorage.getItem(key))
  }, key)
  assert.equal(pending.draft.text, 'Backgrounded before autosave')
  await draftSaved(p)
  assert.equal(await p.evaluate((key) => sessionStorage.getItem(key), key), null)
  await checkEditorFocus(answer)
  await answer.fill('Edited after returning')
  await draftSaved(p)
  await action(p, 'pause')
  await action(p, 'resume')
  assert.equal(await answer.inputValue(), 'Edited after returning')
  assert.equal(await p.locator('dialog[open]').count(), 0)

  // A second suspension can supersede the first handoff before its write
  // finishes. Commit the earlier edit but interrupt the later one until reload.
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (row, key) {
      if (key === 'progress' && row.value.includes('Interrupted second edit'))
        throw new DOMException('Full', 'QuotaExceededError')
      return put.call(this, row, key)
    }
    const box = document.querySelector('#answer')
    for (const text of ['First in flight', 'Interrupted second edit']) {
      box.value = text
      box.dispatchEvent(new Event('input', { bubbles: true }))
      window.dispatchEvent(new Event('studio-pause'))
    }
  })
  await p.locator('#toast.open').filter({ hasText: 'Free up space' }).waitFor()
  const remaining = await p.evaluate((key) => JSON.parse(sessionStorage.getItem(key)), key)
  assert.equal(JSON.parse(remaining.sending).text, 'First in flight')
  assert.equal(remaining.draft.text, 'Interrupted second edit')
  await p.reload()
  await draftSaved(p)
  assert.equal(await answer.inputValue(), 'Interrupted second edit')
  assert.equal(await p.locator('dialog[open]').count(), 0)
  await p.reload()
  assert.equal(await answer.inputValue(), 'Interrupted second edit')
  await context.close()
  console.log('Draft focus, completed suspension and interrupted reload recovery passed.')
}

async function devices() {
  // An intercept-only synthetic server. Exercise browser fetch binding, client
  // encryption, a second browser and restored notes without a real database.
  const row = { revision: 0, updated_at: new Date().toISOString() }
  const a = await browser.newContext({ serviceWorkers: 'block' })
  const b = await browser.newContext({ serviceWorkers: 'block' })
  let proof
  let offlineB = false
  for (const ctx of [a, b])
    await ctx.route(/^https:\/\//, async (route) => {
      if (ctx === b && offlineB) return route.abort('internetdisconnected')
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
  // Both devices start from the latest copy. Keep the second device's
  // settings open while it reconnects with a conflicting edit.
  await q.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor()
  await action(p, 'syncPanel')
  await action(p.locator('dialog'), 'sync')
  await action(p.locator('dialog'), 'close')
  async function addNote(page, text) {
    await action(page, 'note')
    await page.fill('#ntext', text)
    await action(page.locator('dialog'), 'savenote')
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  }
  offlineB = true
  await addNote(q, 'Offline note')
  await q.locator('.toptools .local').filter({ hasText: 'Offline' }).waitFor()
  await action(q, 'syncPanel')
  await addNote(p, 'Newer remote note')
  await p.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor()
  const sheet = q.locator('dialog[open]')
  await button(sheet, 'sync').focus()
  offlineB = false
  await q.evaluate(() => window.dispatchEvent(new Event('online')))
  const compare = button(sheet, 'resolve')
  await compare.waitFor()
  assert.equal(await compare.innerText(), 'Compare versions')
  assert(await compare.evaluate((el) => document.activeElement === el))
  await compare.click()
  await sheet.locator('.versions').waitFor()
  const versions = await sheet.locator('.docsummary').allTextContents()
  assert.match(versions[0], /Offline note/)
  assert.match(versions[1], /Newer remote note/)
  await a.close()
  await b.close()
  console.log('Encrypted sync and device pairing passed.')
}
async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: ['--disable-features=OverlayScrollbar'],
  })
  await sidebar(await browser.newContext({
    viewport: { width: 1036, height: 704 },
    deviceScaleFactor: 1.25,
    serviceWorkers: 'block',
  }))
  await study(await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }))
  await windows(await browser.newContext({ serviceWorkers: 'block' }))
  await storageFailures(await browser.newContext({ serviceWorkers: 'block' }))
  await draftRecovery(await browser.newContext({ serviceWorkers: 'block' }))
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
