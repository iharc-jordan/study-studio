// A tab can outlive its Windows service. Redrawing it must not need an image server.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')
const { chromium } = require('playwright')

async function checkImages(page, landscapes = 0) {
  assert.equal(await page.locator('.brand img:visible').count(), 1)
  assert.equal(await page.locator('.landscape img').count(), landscapes)
  const broken = await page.evaluate(async () => {
    const favicon = new Image()
    favicon.src = document.querySelector('link[rel="icon"]').href
    const images = [favicon, ...document.images]
    const decoded = await Promise.allSettled(images.map((img) => img.decode()))
    return images
      .filter((img, i) => decoded[i].status !== 'fulfilled' || !img.naturalWidth || !img.naturalHeight)
      .map((img) => img.src.slice(0, 80))
  })
  assert.deepEqual(broken, [])
}

async function checkExpiry(browser, url) {
  const page = await browser.newPage({ timezoneId: 'Asia/Tokyo', viewport: { width: 1036, height: 704 } })
  page.setDefaultTimeout(9000)
  let receipt = { build: 42, expires: '2031-03-29T22:10:00Z' }
  const requests = []
  page.on('request', (req) => {
    if (req.method() !== 'GET' || !req.url().startsWith(url)) requests.push(new URL(req.url()).pathname)
  })
  await page.route(url + 'desktop/status', (route) => route.fulfill({ json: { ok: true, testFlight: receipt } }))
  await page.clock.install({ time: new Date('2031-02-28T23:54:30Z') })
  await page.clock.pauseAt(new Date('2031-02-28T23:55:00Z'))
  await page.goto(url)
  await page.waitForSelector('.home')
  const notice = page.locator('.home [data-act=testFlight]')
  const dialog = page.locator('dialog[open]')
  assert.equal(await notice.count(), 0)
  await page.locator('[data-act=settings]:visible').first().click()
  await dialog.locator('[data-act=testFlight]').click()
  await dialog.getByText('Plan to renew on March 1, 2031').waitFor()
  await dialog.locator('[data-act=close]').first().click()
  await page.clock.fastForward(301000)
  await notice.filter({ hasText: 'Build 42 expires March 29, 2031' }).waitFor()
  await page.setViewportSize({ width: 320, height: 625 })
  assert.equal(await notice.locator('b').evaluate((el) => el.getClientRects().length), 1)
  await page.setViewportSize({ width: 1036, height: 704 })
  await notice.click()
  await dialog.getByText('Check for a new build').waitFor()
  assert.match(await dialog.innerText(), /22:10 UTC/)
  assert.match(await dialog.innerText(), /Review renewal → Create private build/)
  await dialog.locator('[data-act=close]').first().click()
  await page.clock.setSystemTime(new Date('2031-03-29T22:09:59Z'))
  await page.clock.fastForward(301000)
  await notice.filter({ hasText: 'Build 42 expired' }).waitFor()
  receipt = { build: 43, expires: '2031-06-15T11:20:00Z' }
  await page.clock.fastForward(301000)
  await notice.waitFor({ state: 'detached' })
  await page.locator('[data-act=settings]:visible').first().click()
  await dialog.getByText('Build 43 expires June 15, 2031').waitFor()
  assert(requests.every((path) => ['/desktop/status', '/desktop/bootstrap'].includes(path)))
  await page.close()
  console.log('Desktop expiry, renewal notice and updated date passed with a local fixture.')
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined, headless: true })
  const service = spawn(
    process.env.PYTHON || 'python',
    ['-I', '-B', '-X', 'utf8', path.join(__dirname, 'desktop_fixture.py')],
    { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true },
  )
  const stopped = once(service, 'close')
  try {
    const lines = createInterface({ input: service.stdout })
    const [url] = await Promise.race([
      once(lines, 'line'),
      stopped.then(() => {
        throw new Error('The desktop fixture failed to start.')
      }),
    ])
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
    await checkExpiry(browser, url)
    const page = await browser.newPage()
    page.setDefaultTimeout(11000)
    await page.clock.install()
    // Start directly on Practice so that Today cannot prime the two course images.
    await page.goto(url + '#practice')
    await page.waitForSelector('body[data-section=practice]')
    await page.reload()
    await page.waitForSelector('body[data-section=practice]')
    await checkImages(page)
    const logo = 'data:image/svg+xml;base64,' + readFileSync(path.join(__dirname, '../web/mark.svg')).toString('base64')
    assert.equal(await page.locator('.brand img').first().getAttribute('src'), logo)
    // Extensions and other browser UI can temporarily annotate the tab icon.
    // That artwork must never leak into an in-app navigation button.
    await page.evaluate(() => {
      document.querySelector('link[rel=icon]').href =
        'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>')
    })
    // A background heartbeat only keeps the helper alive. It should not
    // contact the tutor, update study time or trigger cloud traffic.
    const background = []
    const track = (req) => background.push(new URL(req.url()).pathname)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    page.on('request', track)
    const heartbeat = page.waitForResponse(url + 'desktop/status')
    await page.clock.fastForward(301000)
    assert.equal((await heartbeat).status(), 200)
    page.off('request', track)
    assert.deepEqual(background, ['/desktop/status'])
    const resume = page.waitForResponse(url + 'desktop/status')
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.equal((await resume).status(), 200)
    service.stdin.end()
    assert.equal((await stopped)[0], 0)

    const requests = []
    page.on('request', (req) => {
      const { protocol, pathname } = new URL(req.url())
      if (protocol === 'http:' && /^\/(mark|playa|fire)\.svg$/.test(pathname)) requests.push(pathname)
    })
    for (const section of ['progress', 'today']) {
      await page.locator(`button[data-act=go][data-val="${section}"]:visible`).first().click()
      await page.waitForSelector(`body[data-section="${section}"]`)
      await checkImages(page, section === 'today' ? 2 : 0)
      assert(await page.locator('.brand img').evaluateAll((images, expected) =>
        images.length > 0 && images.every((image) => image.src === expected), logo),
        'The tab icon replaced the in-app logo')
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await checkImages(page, 2)
    assert.deepEqual(requests, [])
    console.log('Desktop artwork survived service shutdown.')
  } finally {
    if (!service.stdin.writableEnded) service.stdin.end()
    await browser.close()
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
