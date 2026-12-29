// Synthetic browser time, isolated storage and intercepted requests only.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const root = path.resolve(__dirname, '../web')
const origin = 'https://clock.invalid/'
const instant = (time) => new Date('2031-04-' + time + '-05:00')
const open = async (browser, paired) => {
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
  const traffic = []
  const errors = []
  await context.route('**/*', async (route) => {
    const req = route.request()
    if (!req.url().startsWith(origin)) {
      traffic.push(req.method())
      return route.fulfill({
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'OPTIONS, GET',
          'Access-Control-Allow-Headers': 'apikey, x-studio-proof',
        },
        json: [{ revision: 1, updated_at: instant('10T10:00:00').toISOString() }],
      })
    }
    const name = new URL(req.url()).pathname.slice(1) || 'index.html'
    if (name === 'setup') return route.fulfill({ contentType: 'text/html', body: '<title>Setup</title>' })
    const file = path.resolve(root, name)
    if (!file.startsWith(root + path.sep)) return route.abort()
    await route.fulfill({ path: file, ...(name.endsWith('.mjs') ? { contentType: 'text/javascript' } : {}) })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.clock.install({ time: instant('10T11:49:00') })
  await page.clock.pauseAt(instant('10T11:50:00'))
  await page.goto(origin + 'setup')
  assert.equal(await page.evaluate(() => new Date().getTimezoneOffset()), -540)
  await page.evaluate(async (paired) => {
    const { createDocument } = await import('./store.mjs')
    const { openStorage } = await import('./platform.mjs')
    const { newCode, keysFor } = await import('./vault.mjs')
    const catalog = await (await fetch('./data/catalog.json')).json()
    const cards = ['ES01', 'ES02', 'ES03', 'F07'].map((unit, i) => ({
      unit, due: '2031-04-' + (11 + i % 3), reason: 'Scheduled review',
    }))
    const doc = createDocument(catalog, { cards, priority: ['ES02'] }, 'Learner')
    const storage = await openStorage()
    let link = null
    if (paired) {
      const code = newCode()
      await storage.setPairing(code)
      link = { hash: (await keysFor(code)).hash, revision: 1, dirty: false, syncedId: doc.id }
    }
    await storage.write(0, JSON.stringify({
      document: doc, settings: { theme: 'system', speed: 1, connectedOnce: true }, link, previous: null,
    }))
  }, paired)
  await page.goto(origin)
  await page.waitForSelector('.home')
  if (paired) await page.locator('.toptools .local').filter({ hasText: 'Synced' }).waitFor({ state: 'attached' })
  traffic.length = 0
  return { page, traffic, errors, context }
}

const saved = (page) => page.evaluate(async () => (await (await import('./platform.mjs')).openStorage()).read())
const counts = (page) => page.locator('.navitem[data-val=review] small').allTextContents()
const greeting = (page) => page.locator('.home h1').textContent()
const day = (page) => page.locator('.pagehead .eyebrow').textContent()
const hours = 3600000

async function dashboard(browser) {
  const { page, traffic, errors, context } = await open(browser, true)
  const before = await saved(page)
  assert.equal(await greeting(page), 'Good morning, Learner.')
  assert.deepEqual(await counts(page), [])
  const link = page.locator('.lower [data-val=review]')
  await link.focus()
  await page.clock.fastForward(10 * 60000 - 1)
  assert.equal(await greeting(page), 'Good morning, Learner.')
  await page.clock.fastForward(1)
  assert.equal(await greeting(page), 'Good afternoon, Learner.')
  await page.clock.fastForward(6 * hours)
  assert.equal(await greeting(page), 'Good evening, Learner.')
  assert.match(await day(page), /April 10$/)
  await page.clock.fastForward(6 * hours)
  assert.match(await day(page), /April 11$/)
  assert.equal(await greeting(page), 'Good morning, Learner.')
  assert.deepEqual(await counts(page), ['1', '1']) // Fire reviews stay held for the baseline.
  assert.equal(await link.textContent(), 'View all 1')
  assert(await link.evaluate((button) => button === document.activeElement))
  assert.equal(await page.locator('.lower [data-act=review]').count(), 1)
  await page.locator('.home [data-act=note]:visible').first().click()
  const note = page.locator('#ntext')
  await note.fill('Draft stays open')
  await note.evaluate((field) => field.setSelectionRange(2, 7))
  await page.clock.fastForward(24 * hours)
  assert.match(await day(page), /April 12$/)
  assert.deepEqual(await counts(page), ['2', '2'])
  assert.equal(await note.inputValue(), 'Draft stays open')
  assert(await note.evaluate((field) => field === document.activeElement && field.selectionEnd === 7))
  assert.deepEqual(await saved(page), before)
  assert.deepEqual(traffic, [])
  assert.deepEqual(errors, [])
  await context.close()
}

async function resumeAndStudy(browser) {
  const { page, traffic, errors, context } = await open(browser, false)
  await page.locator('.navitem[data-val=review]:visible').first().click()
  await page.locator('[data-act=filter][data-val=es]').click()
  await page.clock.setSystemTime(instant('11T18:30:00'))
  await page.evaluate(() => window.dispatchEvent(new Event('studio-resume')))
  assert.match(await day(page), /April 11$/)
  assert.equal(await page.locator('.headrow .pill').textContent(), '1')
  const ready = page.locator('.paper [data-act=review][data-val=ES01]')
  await ready.focus()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.fastForward(24 * hours)
  assert.match(await day(page), /April 11$/)
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(10)
  await saved(page)
  assert.match(await day(page), /April 12$/)
  assert.equal(await page.locator('.headrow .pill').textContent(), '2')
  assert.equal(await page.locator('.paper [data-act=review]').count(), 2)
  assert.equal(await page.locator('.paper [data-act=review]').first().getAttribute('data-val'), 'ES02')
  assert(await ready.evaluate((button) => button === document.activeElement))
  assert.equal(await page.locator('#toast.open').count(), 0)
  assert.equal(await page.locator('[data-act=filter].selected').getAttribute('data-val'), 'es')
  await page.clock.fastForward(6 * hours)
  assert.match(await day(page), /April 13$/)
  assert.equal(await page.locator('.headrow .pill').textContent(), '3')
  assert(await ready.evaluate((button) => button === document.activeElement))
  await page.clock.setSystemTime(instant('12T18:30:00'))
  await page.evaluate(() => window.dispatchEvent(new Event('studio-resume')))
  assert.equal(await page.locator('.headrow .pill').textContent(), '2')
  await page.locator('.navitem[data-val=today]:visible').first().click()
  await page.locator('[data-act=begin][data-val=ES01]').click()
  const answer = page.locator('#answer')
  await answer.fill('My own answer')
  await page.clock.runFor(500)
  await page.locator('#draftstatus').filter({ hasText: 'Draft saved' }).waitFor()
  await answer.evaluate((field) => field.setSelectionRange(1, 5))
  const before = await saved(page)
  await page.clock.fastForward(6 * hours)
  assert.deepEqual(await counts(page), ['3'])
  assert.equal(await answer.inputValue(), 'My own answer')
  assert(await answer.evaluate((field) => field === document.activeElement && field.selectionStart === 1 && field.selectionEnd === 5))
  assert.deepEqual(await saved(page), before)
  assert.deepEqual(traffic, [])
  assert.deepEqual(errors, [])
  await context.close()
}

async function progress(browser) {
  const { page, traffic, errors, context } = await open(browser, false)
  await page.locator('.navitem[data-val=progress]:visible').first().click()
  const end = page.locator('.weekly [role=listitem]').last()
  await end.waitFor()
  const before = await saved(page)
  assert.match(await end.getAttribute('aria-label'), /^Apr 10,/)
  await page.clock.fastForward(14 * hours)
  assert.match(await end.getAttribute('aria-label'), /^Apr 11,/)
  assert.equal(await page.locator('.weekly [role=listitem]').count(), 7)
  await page.locator('button[data-val="progress/notebook"]:visible').first().click()
  const search = page.locator('#log-search')
  await search.fill('term')
  await page.clock.fastForward(24 * hours)
  assert.equal(await search.inputValue(), 'term')
  assert(await search.evaluate((field) => field === document.activeElement))
  assert.deepEqual(await counts(page), ['2', '2'])
  assert.deepEqual(await saved(page), before)
  assert.deepEqual(traffic, [])
  assert.deepEqual(errors, [])
  await context.close()
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  try {
    await dashboard(browser)
    await resumeAndStudy(browser)
    await progress(browser)
    console.log('Idle and resumed Playa dates, greetings, due reviews, focus and local storage passed.')
  } finally {
    await browser.close()
  }
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
