import { native, desktop } from './platform.mjs'
import { $, html, button, modal, toast } from './ui.mjs'

const web = !native && !desktop
let installEvent,
  registration,
  pending = false,
  failure = false
if (web) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installEvent = event
    if ($('#web-ready')) webOptions()
  })
  window.addEventListener('appinstalled', () => {
    installEvent = null
    if ($('#web-ready')) webOptions()
  })
}
function installed() {
  return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
}
export function cacheStatus() {
  if (registration?.waiting) return 'Update ready when all Studio windows close'
  if (registration?.active) return 'Ready for offline study'
  if (pending) return 'Saving courses for offline study…'
  if (failure) return 'Offline setup needs a connection'
  return 'Offline setup unavailable'
}
function update() {
  const label = $('#web-ready')
  if (label) label.textContent = cacheStatus()
  const summary = $('[data-act=webOptions] .rowtitle small')
  if (summary) summary.textContent = cacheStatus()
}
function observe(worker) {
  if (!worker) return
  worker.addEventListener('statechange', () => {
    if (worker.state === 'redundant' && !registration.active) failure = true
    if (['activated', 'redundant'].includes(worker.state)) pending = false
    update()
  })
}
export async function ensureOffline() {
  if (!web || !('serviceWorker' in navigator) || pending) return
  pending = true
  failure = false
  update()
  try {
    if (registration) await registration.update()
    else {
      registration = await navigator.serviceWorker.register('./sw.js', {
        scope: './',
        updateViaCache: 'none',
      })
      registration.addEventListener('updatefound', () => observe(registration.installing))
    }
    observe(registration.installing)
    pending = !!registration.installing
  } catch {
    failure = true
    pending = false
  }
  update()
}
export function webOptions() {
  const standalone = installed()
  modal(
    'Offline study',
    `<div class="status-panel"><b id="web-ready" role="status">${html(cacheStatus())}</b>
    <p>Courses and activities load from this browser once the offline copy is ready. Sync and external links need a connection.</p>
    ${'serviceWorker' in navigator ? button('updateWeb', 'Check for updates', 'RefreshCw', 'secondary') : ''}</div>
    <h3>${standalone ? 'Installed on this device' : 'Add Study Studio to your device'}</h3>
    ${standalone ? '' : installEvent ? button('installWeb', 'Install web app', 'Download', 'primary wide') : '<p>Use the browser’s app installation option or Add to Home Screen if available.</p>'}
    <p>Save a backup before clearing website data. If the installed app opens an empty workspace, connect it from the browser where your progress is saved.</p>
    ${button('settings', 'Settings', 'ArrowLeft', 'link')}`,
  )
}
export async function installWeb() {
  if (!installEvent) return webOptions()
  const prompt = installEvent
  installEvent = null
  try {
    await prompt.prompt()
    await prompt.userChoice
  } catch {
    toast('Open the browser menu to install Study Studio.')
  }
  if ($('#web-ready')) webOptions()
}
