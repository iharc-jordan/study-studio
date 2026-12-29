import {
  $,
  html,
  icon,
  list,
  labels,
  button,
  date,
  score,
  meta,
  empty,
  pill,
  txt,
  symbols,
  go,
} from './ui.mjs'
import { NOTE_KINDS } from './core/common.mjs'

export const fold = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

export function journalTabs(viewName) {
  return `<nav class="journal-tabs" aria-label="Study record">${list(
    [
      ['progress', 'Overview'],
      ['progress/history', 'History'],
      ['progress/notebook', 'Notebook'],
    ],
    ([key, name]) => button('go', name, '', 'record-tab', key, viewName === key ? 'aria-current="page"' : ''),
  )}</nav>`
}
function historyRow(r) {
  const cues = [
    date(r.finished, { month: 'short', day: 'numeric', year: 'numeric' }),
    r.mode === 'lesson' ? 'Exit' : 'Review',
    r.confidence + ' confidence',
  ]
  if (r.hint) cues.push('help used')
  if (r.primed) cues.push('same-day practice')
  if (r.seen) cues.push('repeated')
  if (r.plays) cues.push(r.plays === 1 ? '1 play' : r.plays + ' plays')
  return `<button class="row" data-act="resume" data-val="${r.id}"><i class="badge ${r.course}">${icon(symbols[r.course])}</i>
  <span class="rowtitle"><b>${html(r.title)}</b><small>${html(cues.join(' · '))}</small>${r.note ? '<span class="history-note">' + html(r.note) + '</span>' : ''}</span>
  <span class="duedate">${score[r.rating]}</span>${icon('ChevronRight')}</button>`
}
function notebookRow(n) {
  const when = date(n.stamp, { month: 'short', day: 'numeric', year: 'numeric' })
  return `<article class="note"><div class="between">${meta(labels[n.course] + ' · ' + html(n.kind) + ' · ' + when)}
 <div class="note-actions">${button('editNote', '', 'Pencil', 'icon', n.n, 'aria-label="Edit note" title="Edit note"')}${button('removeNote', '', 'Trash2', 'icon', n.n, 'aria-label="Delete note" title="Delete note"')}</div></div>
 <p>${txt(n.text)}</p></article>`
}
export function journal(data, viewName) {
  const notes = viewName === 'progress/notebook'
  const options = notes
    ? NOTE_KINDS.map((x) => [x, x])
    : [
        ['lesson', 'Lesson exits'],
        ['review', 'Reviews'],
        ['fresh', 'Fresh reviews'],
        ['help', 'With help'],
        ['gap', 'Revisit or partial'],
      ]
  const held = data.heldNotes
  const fields = `<div class="journal-filter">
    <div class="search">${icon('Search')}<input type="search" id="log-search" autocomplete="off" aria-label="Search ${notes ? 'notes' : 'attempts'}" placeholder="${notes ? 'Find a phrase or question' : 'Find a lesson or takeaway'}"></div>
    <select aria-label="Course" id="log-course"><option value="">All courses</option><option value="es">Español</option><option value="fire">Bomberos</option></select>
    <select aria-label="${notes ? 'Note type' : 'Attempt type'}" id="log-kind"><option value="">${notes ? 'All note types' : 'All attempts'}</option>${list(options, ([k, name]) => `<option value="${k}">${name}</option>`)}</select></div>`
  return `<section class="journal">${fields}
 <div class="between headrow"><h2>${notes ? 'Notebook' : 'Attempt history'} <span id="log-count" aria-live="polite"></span></h2>
 ${notes ? button('note', 'New note', 'Plus', 'link') : go('review', 'Go to review')}</div>
 <div class="paper" id="log-body"></div><div id="log-next"></div>
 ${notes && held ? `<p class="caption">${held === 1 ? 'One fire note is' : held + ' fire notes are'} saved for after the baseline.</p>` : ''}
 </section>`
}
export function filterJournal(data, viewName, more = false) {
  const container = $('#log-body')
  if (!container) return
  const notes = viewName === 'progress/notebook'
  const source = notes ? data.notes : data.recent
  const search = fold($('#log-search').value)
  const kind = $('#log-kind').value,
    course = $('#log-course').value
  const matches = source.filter((r) => {
    if (course && course !== r.course) return false
    if (kind) {
      if (notes && r.kind !== kind) return false
      if (!notes) {
        if (['lesson', 'review'].includes(kind) && r.mode !== kind) return false
        if (kind === 'fresh' && (r.mode !== 'review' || r.hint || r.seen || r.primed)) return false
        if (kind === 'gap' && r.rating === 'met') return false
        if (kind === 'help' && !r.hint) return false
      }
    }
    const text = notes
      ? [r.text, r.kind, r.stamp.slice(0, 10)]
      : [r.title, r.note, r.unit, r.finished.slice(0, 10)]
    return !search || fold([...text, labels[r.course]].join(' ')).includes(search)
  })
  const count = more ? container.children.length : 0
  const chunk = matches.slice(count, count + 30)
  const htmlRows = list(chunk, notes ? notebookRow : historyRow)
  const none = source.length
    ? 'No matches. Try another phrase or filter.'
    : notes
      ? 'Save a real exchange or a question you want to revisit.'
      : 'Your first comparison will appear here.'
  if (more) container.insertAdjacentHTML('beforeend', htmlRows)
  else container.innerHTML = htmlRows || empty(none)
  $('#log-count').innerHTML = pill(matches.length)
  $('#log-next').innerHTML =
    count + chunk.length < matches.length
      ? button('moreJournal', 'Show more', 'ChevronDown', 'secondary wide')
      : ''
}
