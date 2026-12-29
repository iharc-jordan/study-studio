import { icons } from './icons.mjs'
export const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s))
export const html = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const txt = (s) => html(s).replace(/\n/g, '<br>')
// Capture the splash artwork before the first render replaces it. Browsers
// and extensions can change the tab icon at any time, even after launch.
const pictures = {
  mark: globalThis.document?.querySelector('#app img[data-art="mark"]')?.getAttribute('src'),
  playa: globalThis.document?.querySelector('meta[data-art="playa"]')?.content,
  fire: globalThis.document?.querySelector('meta[data-art="fire"]')?.content,
}
export function artwork(name) {
  return html(pictures[name] || `./${name}.svg`)
}
export const icon = (name, size = 19) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(
    icons[name] || []
  )
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([a, v]) => a + '="' + html(v) + '"')
          .join(' ') +
        '/>',
    )
    .join('')}</svg>`
export const labels = {
  es: 'Español',
  fire: 'Bomberos',
  today: 'Today',
  courses: 'Courses',
  review: 'Review',
  practice: 'Practice',
  progress: 'Progress',
  library: 'Library',
  map: 'Training map',
  settings: 'Settings',
}
export const symbols = {
  today: 'House',
  es: 'Languages',
  fire: 'Flame',
  courses: 'BookOpen',
  review: 'Layers',
  practice: 'AudioLines',
  progress: 'ChartNoAxesColumn',
  library: 'LibraryBig',
  settings: 'Settings',
}
export const stages = {
  predict: 'Predict',
  learn: 'Learn',
  practice: 'Practice',
  debrief: 'Debrief',
  check: 'Recall',
  reflect: 'Compare',
}
export const score = { again: 'Revisit', partial: 'Partial', met: 'Met criteria' }
export const source = (s) =>
  `<a href="${html(s.url)}" target="_blank" rel="noopener noreferrer">${html(s.title)} ${icon('ArrowUpRight', 15)}</a>`
export const stamp = (d) => new Date(d.slice(0, 10) + 'T12:00:00')
export const date = (d, opts = { month: 'short', day: 'numeric' }) =>
  stamp(d).toLocaleDateString('en-US', opts)
export const list = (a, f) => a.map(f).join('')
export const courses = ['es', 'fire']
export const label = (course) =>
  `<span class="tag ${course}">${icon(symbols[course], 16)}${labels[course]}</span>`
export const button = (action, caption, ico = '', cl = 'plain', value = '', other = '') =>
  `<button type="button" class="${cl}" data-act="${action}" data-val="${html(value)}" ${other}>${ico ? icon(ico, 18) : ''}${caption}</button>`
export const bare = (a, i, t, v = '') =>
  button(a, '', i, 'icon', v, `aria-label="${html(t)}" title="${html(t)}"`)
export const go = (v, name = 'View all') => button('go', name + icon('ArrowRight', 16), '', 'link', v)
export const pill = (name) => `<span class="pill">${name}</span>`
export const meta = (title) => `<div class="eyebrow">${title}</div>`
export const empty = (t) => `<div class="empty">${icon('Check', 21)} ${html(t)}</div>`
export const line = (t, u) => `<section class="line"><b>${t}</b><span>${u}</span></section>`
export const trail = (s) => `<span class="minor">${s}</span>`
export const title = (head, desc, eyebrow = '', right = '') =>
  `<header class="pagehead"><div>${eyebrow ? meta(eyebrow) : ''}<h1>${head}</h1>${desc ? `<p>${desc}</p>` : ''}</div>${right}</header>`
let noticeTimer
export function toast(message) {
  const el = $('#dialog[open] .modal-feedback') || $('#toast')
  clearTimeout(noticeTimer)
  el.textContent = message
  el.classList.add('open')
  noticeTimer = setTimeout(() => {
    el.classList.remove('open')
    if (el.id !== 'toast') el.textContent = ''
  }, 5400)
}
export function modal(title, body, kind = '') {
  const d = $('#dialog')
  d.className = kind
  d.innerHTML = `<div class="between modal-head"><h2 id="modal-title">${html(title)}</h2>${bare('close', 'X', 'Close')}</div>${body}<div class="modal-feedback" role="status" aria-live="polite"></div>`
  if (!d.open) d.showModal()
  d.scrollTop = 0
}
export function syncText(s) {
  const symbol = {
    ok: 'CloudCheck',
    pending: 'CloudUpload',
    syncing: 'RefreshCw',
    local: 'ShieldCheck',
    error: 'CloudOff',
    conflict: 'TriangleAlert',
  }[s.kind]
  return `<span class="sync ${['error', 'conflict'].includes(s.kind) ? 'warn' : ''}">${icon(symbol, 16)}${html(s.text)}</span>`
}
const syncCommand = (s) =>
  s.kind === 'conflict'
    ? ['resolve', 'Compare versions', 'History', 'primary']
    : ['sync', 'Sync now', 'RefreshCw', 'secondary']
export const syncAction = (s) => button(...syncCommand(s), '', 'data-sync-action')
export function showStatus(s) {
  for (const btn of $$('[data-sync]')) {
    btn.innerHTML = syncText(s)
    btn.setAttribute('title', s.message)
  }
  if ($('#syncmessage')) $('#syncmessage').textContent = s.message
  // Reconnection can discover a conflict while the sheet is open. Update
  // the existing button so the sheet keeps its scroll position and focus.
  const action = $('#dialog[open] [data-sync-action]')
  if (!action) return
  const [name, caption, image, style] = syncCommand(s)
  if (action.dataset.act !== name) {
    action.dataset.act = name
    action.className = style
    action.innerHTML = icon(image, 18) + caption
  }
}
export const mediaTime = () =>
  Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Cancun',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(new Date()),
  )
export const intro = (name) =>
  `Good ${mediaTime() < 12 ? 'morning' : mediaTime() < 18 ? 'afternoon' : 'evening'}${name ? ', ' + html(name) : ''}<span class="dot">.</span>`
