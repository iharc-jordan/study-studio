import { $, html, list, icon, button, modal, line, meta, toast, syncAction, syncText } from './ui.mjs'
import {
  native,
  desktop,
  device,
  system,
  local,
  setAppearance,
  importText,
  exportText,
  fitsBackup,
  pulse,
} from './platform.mjs'
import { displayCode } from './vault.mjs'
import qrcode from './qrcode.mjs'
import { summary, pristine } from './store.mjs'
import { cacheStatus, webOptions, installWeb, ensureOffline } from './offline.mjs'

const choice = (id, caption, current, options) =>
  `<label>${caption}<select id="${id}">${list(options, ([key, text]) => `<option value="${key}" ${current === key ? 'selected' : ''}>${text}</option>`)}</select></label>`
const item = (action, ico, name, detail, v = '') =>
  button(
    action,
    `<span class="rowtitle"><b>${name}</b><small>${detail}</small></span>${icon('ChevronRight', 16)}`,
    ico,
    'row',
    v,
  )
function compareDoc(label, doc) {
  const m = summary(doc)
  const date = new Date(m.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
  const excerpt = (text) => html(text.length > 140 ? text.slice(0, 140) + '…' : text)
  const drafts = doc.record.runs
    .filter((r) => !r.finished && r.draft)
    .sort((a, b) => b.touched.localeCompare(a.touched))
    .slice(0, 3)
  const notes = doc.record.notes
    .filter((n) => n.course === 'es')
    .slice(-2)
    .reverse()
  const preview =
    drafts.length || notes.length
      ? `<details><summary>Preview</summary>
      ${list(drafts, (r) => `<p><b>${html(r.unit)} draft</b><br>${excerpt(r.draft)}</p>`)}
      ${list(notes, (n) => `<p><b>Spanish note</b><br>${excerpt(n.text)}</p>`)}
    </details>`
      : ''
  return `<div class="docsummary">${meta(html(label))}<strong>${html(m.name || 'Study Studio')}</strong><small>${html(date)}</small>
  ${line('Finished here', m.finished)}${line('Earlier lessons', m.earlier)}
  ${line('Active · drafts', m.active + ' · ' + m.drafts)}${doc.record.legacyCount ? line('Earlier fire answers', doc.record.legacyCount) : ''}${line('Baseline answers', m.baseline)}
  ${line('Notes · review cards', m.notes + ' · ' + m.cards)}${preview}</div>`
}
const twoDocs = (a, b) =>
  `<div class="versions">${compareDoc('This device', a)}${compareDoc('Incoming copy', b)}</div>`
const instructions =
  'Use a device already connected to Study Studio. Choose Settings → Devices & backups → Connect another device.'

// Only the Windows installation that received a build receipt has this
// information. Keep it out of the study record, backups and cloud sync.
let testFlight = null
const longDate = (time) =>
  new Date(time).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })
function buildInfo() {
  if (!testFlight) return
  const end = Date.parse(testFlight.expires)
  const start = Date.parse(testFlight.expires.slice(0, 10)) - 28 * 86400000
  const now = Date.now()
  return {
    label: `Build ${testFlight.build} ${now < end ? 'expires' : 'expired'} ${longDate(end)}`,
    time: testFlight.expires.slice(11, 16) + ' UTC',
    suggested: longDate(start),
    due: now >= start,
  }
}
export function showTestFlight(receipt = testFlight) {
  if (!desktop) return
  testFlight = Number.isSafeInteger(receipt?.build) && receipt.build > 0 &&
    typeof receipt.expires === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(receipt.expires) &&
    Number.isFinite(Date.parse(receipt.expires)) ? receipt : null
  const info = buildInfo()
  const existing = $('.home [data-act="testFlight"]')
  if (!info?.due) return existing?.remove()
  if (existing) {
    const label = existing.querySelector('[data-build]')
    if (label.textContent !== info.label) label.textContent = info.label
    return
  }
  $('.home .pagehead')?.insertAdjacentHTML('afterend', button('testFlight',
    `<span><b>TestFlight</b> · <span data-build>${html(info.label)}</span></span>${icon('ChevronRight', 16)}`,
    'CalendarCheck', 'import-hint'))
}
export function controls({ store, refresh, prepare, closeApp, openLibrary }) {
  let preview = null
  const d = $('#dialog')
  // Wipe QR codes and imported files from the page as soon as the sheet closes.
  d.addEventListener('close', () => {
    if (!d.open) {
      d.replaceChildren()
      d.className = ''
      preview = null
    }
  })
  const close = () => d.close()
  const download = async (data, kind = 'Backup') => {
    const archive = !native && !fitsBackup(data)
    const filename = 'Study Studio ' + (archive ? 'Archive' : kind) + ' ' + new Date().toISOString().slice(0, 10) + '.json'
    if (!(await exportText(data, filename, { archive }))) return
    if (archive) {
      modal('Archive download started',
        `<p>This older record exceeds the 32 MiB import limit. You can read the JSON file, but Studio can’t restore it at this size.</p>
        <p>Keep the file private. Save a smaller backup before switching devices.</p>
        ${button('close', 'Got it', '', 'primary')}`)
    } else toast(native ? 'Backup shared.' : 'Backup download started.')
  }
  function settings() {
    const prefs = store.options
    const build = buildInfo()
    modal(
      'Settings',
      `<div class="setting-list">
    ${item('syncPanel', 'TabletSmartphone', 'Devices & backups', html(store.status.text))}
    ${item('appearance', 'SlidersHorizontal', 'Name, appearance & audio', html({ system: 'Use device theme', light: 'Light', dark: 'Dark' }[prefs.theme]) + ' · ' + prefs.speed + '×')}
    ${native ? item('reminder', 'Bell', 'Practice reminder', 'Optional notification on this device') : ''}
    ${desktop ? item('allowance', 'AudioLines', 'Tutor & voice', 'Check signed-in Codex allowance') : ''}
    ${build ? item('testFlight', 'CalendarCheck', 'TestFlight on iPhone & iPad', html(build.label)) : ''}
    ${!desktop && !native ? item('webOptions', 'Download', 'Offline study & installation', html(cacheStatus())) : ''}
    ${item('library', 'LibraryBig', 'Library', 'Sources, dates and scope')}
    ${item('privacy', 'ShieldCheck', 'About & privacy', 'How your work is stored')}
   </div>
   <div class="caption">Study Studio 1.0 · ${device}<br>Schedule follows Playa del Carmen time.</div>
   ${desktop ? button('quit', 'Quit desktop app', 'Power', 'link') : ''}`,
    )
  }
  function syncPanel() {
    const connected = store.paired
    modal(
      'Devices & backups',
      `<div class="status-panel"><div data-sync>${syncText(store.status)}</div><p id="syncmessage">${html(store.status.message)}</p>
    ${connected ? syncAction(store.status) : button('pair', 'Connect this device', 'QrCode', 'primary')}</div>
    <div class="setting-list">${connected ? item('pairCode', 'QrCode', 'Connect another device', 'Show a private QR and pairing code') : ''}
    ${item('backup', 'FileDown', 'Save a backup', 'Includes answers, notes, drafts and tutor conversations')}
    ${item('restore', 'FileUp', 'Open a backup', 'Compare copies before switching')}
    ${store.hasPrevious ? item('backup', 'History', 'Save the previous copy', 'Export the record from before the last transfer', 'previous') : ''}</div>
    <p class="caption">File backups are readable by anyone with the file. Keep them private. They contain no pairing code.</p>
    <div class="between">${button('settings', 'Settings', 'ArrowLeft', 'link')}
    ${store.db.link ? button('disconnect', 'Disconnect', '', 'link') : ''}</div>`,
    )
  }
  async function showConflict() {
    const p = await store.comparison()
    if (!d.open) return
    if (!p) return syncPanel()
    modal(
      'Two copies changed',
      `<p>Both devices saved work. Choose which copy to keep in sync. You can download both files before you decide.</p>
    ${twoDocs(p.current, p.remote.document)}
    <div class="wrap">${button('backupConflict', 'Save this file', 'Download', 'secondary', 'local')}${button('backupConflict', 'Save incoming file', 'Download', 'secondary', 'remote')}</div>
    <p>Studio saves the other copy on this device until the next transfer.</p>
    <div class="wrap">${button('chooseCopy', 'Keep this device', '', 'primary', 'local')}${button('chooseCopy', 'Use incoming copy', '', 'secondary', 'remote')}</div>`,
    )
  }
  async function inspectCode(input) {
    const candidate = await store.previewPair(input)
    if (!d.open) return
    preview = candidate
    const src = candidate.remote.document
    modal(
      'Connect workspace',
      `<p>${src ? 'This will open the private workspace and sync future changes.' : 'This is an empty workspace. Connecting it will sync the work on this device.'}</p>
    ${src ? twoDocs(candidate.current, src) : compareDoc('This device', candidate.current)}
    ${src && !pristine(candidate.current) ? '<p>Save a file first to keep a permanent copy of your current work. Your local copy will also be available until the next transfer.</p>' + button('backup', 'Save current copy', 'Download', 'secondary') : ''}
    <div class="wrap actions">${button('connect', 'Connect & sync', 'CloudCheck', 'primary')}${button('close', 'Cancel')}</div>`,
    )
  }
  async function changed() {
    close()
    pulse('success')
    await refresh(true)
  }
  return async (action, v) => {
    switch (action) {
      case 'settings':
        return settings()
      case 'webOptions':
        return webOptions()
      case 'installWeb':
        return installWeb()
      case 'updateWeb':
        await ensureOffline()
        if ($('#web-ready')) toast(cacheStatus())
        return
      case 'appearance':
        return modal(
          'Make it yours',
          `<label>First name (optional)<input id="profile-name" autocomplete="off" maxlength="32" value="${html(store.name)}" placeholder="Your name"></label>
      ${choice('theme', 'Appearance', store.options.theme, [
        ['system', 'Follow device'],
        ['light', 'Light'],
        ['dark', 'Dark'],
      ])}
      ${choice('reading', 'Study text size', store.options.reading || 'regular', [
        ['regular', 'Regular'],
        ['large', 'Large'],
        ['largest', 'Extra large'],
      ])}
      ${choice('speed', 'Spanish voice speed', store.options.speed, [
        [0.8, 'Slower · 0.8×'],
        [1, 'Normal · 1×'],
        [1.15, 'Faster · 1.15×'],
      ])}
      <p>Voice speed and appearance apply just to this device.</p>${button('preferences', 'Save changes', 'Check', 'primary')}`,
        )
      case 'preferences': {
        await prepare()
        const settings = {
          name: $('#profile-name').value,
          theme: $('#theme').value,
          reading: $('#reading').value,
          speed: Number($('#speed').value),
        }
        await store.preferences(settings)
        setAppearance(settings.theme, settings.reading)
        close()
        await refresh(false)
        toast('Preferences saved.')
        return
      }
      case 'library':
        close()
        return openLibrary()
      case 'syncPanel':
        await prepare()
        return syncPanel()
      case 'sync':
        await store.sync()
        if (d.open) syncPanel()
        return
      case 'resolve':
        return showConflict()
      case 'chooseCopy':
        try {
          await store.resolve(v)
        } catch (e) {
          if (e.code !== 'storage_conflict') throw e
          await showConflict()
          toast('The saved copies changed. Review the updated details before choosing.')
          return
        }
        await changed()
        return
      case 'backupConflict':
        if (!store.problem) return showConflict()
        return download(
          v === 'remote' ? JSON.stringify(store.problem.remote.document) : await store.backup(),
          v === 'remote' ? 'Incoming' : 'Device',
        )
      case 'disconnect':
        return modal(
          'Disconnect this device?',
          `<p>The saved work stays on this device. Future edits won’t sync. Keep the pairing code somewhere safe before disconnecting your last device.</p>
      ${store.db.link?.dirty ? '<p class="warn">This device has changes that haven’t synced.</p>' : ''}
      <div class="wrap">${button('forgetPair', 'Disconnect', 'Unlink', 'danger')}${button('close', 'Stay connected', '', 'secondary')}</div>`,
        )
      case 'forgetPair':
        await store.disconnect()
        await changed()
        return
      case 'pairCode': {
        const code = await store.code()
        const qr = qrcode(0, 'Q')
        qr.addData(code, 'Alphanumeric')
        qr.make()
        const size = qr.getModuleCount()
        let path = ''
        for (let y = 0; y < size; y++)
          for (let x = 0; x < size; x++) if (qr.isDark(y, x)) path += 'M' + x + ' ' + y + 'h1v1h-1Z'
        modal(
          'Connect another device',
          `<p>In Study Studio on your other device, choose <b>Connect your workspace</b>. Scan here or enter the code.</p>
      <svg class="pair-qr" viewBox="-4 -4 ${size + 8} ${size + 8}" role="img" aria-label="Private pairing QR code" shape-rendering="crispEdges"><path d="${path}" fill="#072622"/></svg>
      <div class="code">${displayCode(code)}</div><p class="caption">This code gives full access to your progress. Keep it private.</p>
      <div class="wrap">${button('close', 'Done', 'Check', 'primary')}${native ? '' : button('copyCode', 'Copy code', 'Copy', 'secondary')}</div>`,
          'secret',
        )
        return
      }
      case 'copyCode': {
        try {
          await navigator.clipboard.writeText($('.code').textContent.replaceAll(' ', ''))
          toast('Copied. Avoid sharing this code.')
        } catch {
          toast('Select the code to copy it manually.')
        }
        return
      }
      case 'pair':
        await prepare()
        return modal(
          'Connect your workspace',
          `<p>${instructions}</p>
       ${native ? button('scan', 'Scan QR code', 'QrCode', 'primary wide') : ''}
       <label for="pairing">${native ? 'Or enter your code' : 'Pairing code'}</label>
       <input id="pairing" class="entry-code" maxlength="44" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="26 characters">
       <p class="caption">Studio encrypts progress before it leaves your device. Never send the code to anyone.</p>
       <div class="wrap">${button('pairPreview', 'Continue', 'ArrowRight', 'secondary')}${button('close', 'Cancel')}</div>`,
          'pair',
        )
      case 'scan': {
        const res = await system('scanPairing')
        if (!res.value) return
        return inspectCode(res.value)
      }
      case 'pairPreview':
        return inspectCode($('#pairing').value)
      case 'connect':
        await store.connect(preview)
        await changed()
        return
      case 'backup':
        await prepare()
        return download(await store.backup(v === 'previous'), v === 'previous' ? 'Previous' : 'Backup')
      case 'restore': {
        const input = await importText()
        if (input === null || !d.open) return
        await prepare()
        preview = await store.preview(input)
        modal(
          'Review the backup',
          `${twoDocs(preview.current, preview.document)}<p>Using this file replaces your current work${store.paired ? ' on all paired devices' : ''}. Save a copy first if you need both.</p>
        <div class="wrap">${button('backup', 'Save current copy', 'Download', 'secondary')}${button('applyBackup', 'Use this file', 'Check', 'primary')}</div>`,
        )
        return
      }
      case 'applyBackup':
        await store.restore(preview)
        await changed()
        return
      case 'reminder': {
        const r = await system('getReminder')
        const time = [r.hour, r.minute].map((x) => String(x).padStart(2, '0')).join(':')
        return modal(
          'Practice reminder',
          `<p>Get one daily reminder in your device’s local time. You can turn it off here at any time.</p>
       ${r.permission === 'denied' ? '<p>Allow notifications for Study Studio in iOS Settings to use a reminder.</p>' : ''}
       <label>Time<input id="time" type="time" value="${time}"></label>
       <div class="wrap">${button('notify', r.enabled ? 'Update reminder' : 'Turn on reminder', 'Bell', 'primary', 'on')}
       ${r.enabled ? button('notify', 'Turn off', '', 'secondary', 'off') : ''}</div>`,
        )
      }
      case 'notify': {
        const [hour, minute] = $('#time').value.split(':').map(Number)
        const r = await system('setReminder', { enabled: v === 'on', hour, minute })
        if (v === 'on' && !r.enabled) throw new Error('Notifications are off. Enable them in iOS Settings.')
        close()
        toast(r.enabled ? 'Reminder saved.' : 'Reminder off.')
        return
      }
      case 'testFlight': {
        const build = buildInfo()
        if (!build) return settings()
        return modal(
          'TestFlight on iPhone & iPad',
          `<p><b>${html(build.label)} at ${html(build.time)}.</b> This is the last private build confirmed on this PC.</p>
          <h3>${build.due ? 'Check for a new build' : 'Plan to renew on ' + html(build.suggested)}</h3>
          <p>Open <b>Study Studio - TestFlight</b> in Windows Start. Check the current build, then choose <b>Review renewal → Create private build</b> when needed.</p>
          <p>Keep this PC online until the build is ready. In TestFlight, tap <b>Update</b> or enable <b>Automatic Updates</b>.</p>
          <p class="caption">You can turn off this PC for everyday sync. The desktop and web apps keep working after a TestFlight build expires.</p>
          ${button('settings', 'Settings', 'ArrowLeft', 'link')}`,
        )
      }
      case 'allowance':
        return modal(
          'Desktop tutor',
          `<p>Typed and live voice lessons use your Codex sign-in and shared allowance. Studio pauses when usage reaches 90% or the balance is unavailable. There is no paid API fallback.</p><p id="used"></p>${button('meter', 'Check allowance', 'Activity', 'primary')}`,
        )
      case 'meter': {
        const r = await local('usage')
        if ($('#used'))
          $('#used').textContent =
            r.usage.used + '% used. ' + (r.allowed ? 'Tutor available.' : 'Tutor paused.')
        return
      }
      case 'privacy':
        return modal(
          'About Study Studio',
          `<p>Use classroom examples for individual study. Confirm current rules, training and supervised procedures with the relevant authority.</p>
      <h3>Your study record</h3><p>Answers, notes, drafts and saved tutor text stay on this device. Connected devices exchange an encrypted copy via Supabase. Supabase receives access and request metadata. The pairing code stays on your devices.</p>
      <p>Studio uses local voices for speech. ${desktop ? 'For optional tutoring, OpenAI receives the current lesson context and recent messages. Voice mode also sends live microphone audio. Studio does not save microphone recordings.' : native ? 'When available, Spanish tutoring runs on this device with Apple Intelligence. The camera is used only to read a pairing code.' : 'This edition does not use a remote AI tutor.'}</p>
      <p>Save a private backup before removing the app or clearing website data. Links in the library open the publisher’s site.</p>
      <small>Course edition ${html(store.db.document.record.edition)}</small>`,
        )
      case 'quit':
        return closeApp()
      default:
        throw new Error('This action is unavailable.')
    }
  }
}
