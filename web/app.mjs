import { filterJournal } from './journal.mjs'
import { NOTE_KINDS, timestamp } from './core/common.mjs'
import { request } from './core/engine.mjs'
import {
  $,
  $$,
  artwork,
  icon,
  html,
  txt,
  labels,
  date,
  list,
  courses,
  button,
  bare,
  toast,
  modal,
  showStatus,
} from './ui.mjs'
import {
  native,
  desktop,
  system,
  local,
  pulse,
  setAppearance,
  speak,
  stop,
  openStorage,
} from './platform.mjs'
import { Workspace } from './store.mjs'
import { screens, recoveredDraft } from './screens.mjs'
import { controls, showTestFlight } from './settings.mjs'
import { createPractice } from './practice.mjs'
import { updateLab } from './labs.mjs'
import { ensureOffline } from './offline.mjs'

let data,
  run,
  viewName = 'today',
  busy = false,
  voice = null,
  lastDraft = '',
  draftTimer,
  bookFilter = '',
  bookCategory = 'All',
  reviewCourse = 'all',
  part = [],
  chatBusy = false
let pageVersion = 0,
  loadingHistory = 0,
  queuedHistory = false
let store,
  practice,
  tutorReady = false,
  settingsAction,
  closed = false
const due = () => data.cards.filter((c) => c.ready)
const sections =
  /^(?:today|courses|es|fire|review|progress(?:\/(?:notebook|history))?|library|map|practice(?:\/[0-9])?|lesson\/[a-f0-9]{20})$/
const urlPage = () => (sections.test(location.hash.slice(1)) ? location.hash.slice(1) : 'today')
function rememberPage(page, replace = false) {
  if (location.hash === '#' + page) return
  try {
    history[replace ? 'replaceState' : 'pushState'](null, '', '#' + page)
  } catch {}
}
const ref = () => ({ id: run.id, rev: run.rev, draftVersion: run.draftVersion || 0 })
const openRun = (id) => 'lesson/' + id
function message(m) {
  return `<div class="message ${m.role}"><small>${m.role === 'user' ? 'You' : 'Tutor'}${m.medium === 'voice' ? ' · Voice' : ''}</small><div>${txt(m.text)}</div></div>`
}
function builder() {
  let parts = run.chunks
  $('#builder').innerHTML =
    `<div class="wrap drop">${list(part, (i) => button('drop', html(parts[i]), '', 'chip selected', i)) || 'Your sentence'}</div>
 <div class="wrap">${list(
   parts
     .map((x, i) => i)
     .reverse()
     .filter((i) => !part.includes(i)),
   (i) => button('piece', html(parts[i]), '', 'chip', i),
 )}
 ${part.length ? bare('clear', 'RotateCcw', 'Reset sentence') : ''}</div>
 ${part.length === parts.length ? `<p>${part.every((val, i) => parts[val] === parts[i]) ? 'That matches the example. Try saying it without looking.' : 'That differs from the example. Compare the order, or ask about your variation.'}</p>` : ''}`
}

let editing
function noteModal(v, original = null) {
  editing = original
  const choice = original?.course || v || run?.course || viewName
  const kind = original?.kind || (v === 'es' ? 'Field report' : 'Learning note')
  modal(
    original ? 'Edit note' : 'Add a note',
    `<p>Capture a real exchange, a question or a problem. Notes never change a score.</p>
  <label>Course<select id="ncourse">${list(courses, (k) => `<option value="${k}" ${choice === k ? 'selected' : ''}>${labels[k]}</option>`)}</select></label>
  <label>Type<select id="nkind">${list(NOTE_KINDS, (k) => `<option ${kind === k ? 'selected' : ''}>${k}</option>`)}</select></label>
  <textarea aria-label="Note" id="ntext" rows="4" maxlength="1500" placeholder="Leave out names and sensitive details.">${html(original?.text)}</textarea>
  ${button('savenote', original ? 'Save changes' : 'Save note', 'Check', 'primary')}`,
  )
}
function findNote(id) {
  const note = data.notes.find((n) => n.n === Number(id))
  if (!note) throw new Error('Reopen the notebook to see the latest notes.')
  return note
}
async function finishNote(announcement) {
  $('#dialog').close()
  editing = null
  if (viewName.startsWith('progress')) {
    if (viewName === 'progress/notebook') {
      data = await api('state')
      filterJournal(data, viewName)
      if ($('#log-search').value || $('#log-course').value || $('#log-kind').value)
        announcement += ' Current filters still apply.'
    } else await route('progress/notebook')
  } else {
    // The next visibility check should not announce our own note as a remote
    // change. Leave any lesson editor and its selection exactly where they are.
    data.notes = (await api('state')).notes
    if (data.notes.length) $('.import-hint')?.remove()
  }
  toast(announcement)
}
function spanishKeys() {
  if (!$('#answer') || run?.course !== 'es') return
  $('#draftstatus').insertAdjacentHTML(
    'afterend',
    `<div class="accent-keys" role="group" aria-label="Spanish punctuation and accents">${list([...'¿¡áéíóúüñ'], (c) => button('accent', c, '', 'accent', c))}</div>`,
  )
}
function insertAccent(value) {
  const box = $('#answer')
  if (
    !box ||
    box.disabled ||
    !value ||
    box.value.length - (box.selectionEnd - box.selectionStart) >= box.maxLength
  )
    return
  box.focus({ preventScroll: true })
  box.setRangeText(value, box.selectionStart, box.selectionEnd, 'end')
  box.dispatchEvent(new Event('input', { bubbles: true }))
}
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.accent-keys button')) e.preventDefault()
})
async function api(path, body = {}, keepalive = false) {
  if (path === 'chat' || path === 'voice') {
    const context = await store.api('context', body)
    const reply = desktop
      ? await local(path, { ...body, context })
      : await system('tutor', { text: body.text, context })
    if (path === 'chat') {
      const items = [
        { role: 'user', text: body.text },
        { role: 'assistant', text: reply.text },
      ]
      await store.api('messages', { ...body, items, medium: 'text' })
    }
    return reply
  }
  if (path === 'poll' || path === 'stop') {
    const reply = await local(path, body, keepalive)
    if (reply.items?.length) await store.api('messages', { ...body, items: reply.items, medium: 'voice' })
    return reply
  }
  return store.api(path, body)
}

function currentScreen() {
  return screens({ data, run, viewName, bookFilter, bookCategory, reviewCourse, store, practice, tutorReady })
}
function draw() {
  const s = currentScreen(),
    inScene = viewName.startsWith('practice/')
  document.body.classList.toggle('immersive', !!run || inScene)
  document.body.classList.toggle('in-lesson', !!run)
  document.body.dataset.section = s.section
  document.title = (run?.title || labels[s.section] || 'Study') + ' · Studio'
  practice.unmount()
  $('#app').innerHTML =
    s.nav() +
    `<main id="main" tabindex="-1">${s.topbar()}<div class="container ${run ? 'studying' : ''}" id="page">${s.page()}</div></main>` +
    s.tabs()
  if (s.section === 'practice') practice.mount($('#page'), viewName)
  if ($('#builder')) builder()
  updateLab(run)
  if ($('#thread')) $('#thread').scrollTop = $('#thread').scrollHeight
  if (run) {
    restoreDraft()
    spanishKeys()
  }
  if (s.section === 'progress') filterJournal(data, viewName)
  if (s.section === 'today' && desktop) showTestFlight()
}
function pageTop() {
  window.scrollTo(0, 0)
  $('#main')?.focus({ preventScroll: true })
}

async function listen() {
  const target = run,
    request = ref()
  const btn = $('[data-act=listen]')
  const result = await api('audio', request)
  if (run !== target || !btn.isConnected) return
  stop()
  const old = btn.innerHTML
  btn.disabled = true
  btn.dataset.playing = 'true'
  btn.innerHTML = icon('AudioLines') + ' Playing…'
  let commit
  function markPlayed() {
    if (run !== target) return
    commit = api('played', request)
      .then((saved) => {
        if (run !== target || !$('#playcount')) return
        run.record.plays = saved.plays
        $('#playcount').textContent = saved.plays + ' of 2 plays'
      })
      .catch(reportProblem)
  }
  speak(result.line, store.options.speed, markPlayed)
    .catch(reportProblem)
    .finally(async () => {
      await commit
      if (btn.isConnected) {
        delete btn.dataset.playing
        btn.innerHTML = old
        btn.disabled = run.stage === 'check' && run.record.plays >= 2
      }
    })
}

function formData() {
  const extra =
    run?.mode !== 'baseline'
      ? {}
      : run.stage === 'probe'
        ? { memory: $('#memory')?.value || 'unsure', exposure: $('#exposure')?.value || 'unsure' }
        : { changed: !!$('#changed')?.checked, rating: $('#comparison')?.value || '' }
  return {
    ...extra,
    text: $('#answer')?.value || '',
    help: !!$('#help')?.checked || $('#transcript')?.hidden === false,
    confidence: $('input[name="confidence"]:checked')?.value || null,
  }
}
function showForm(form) {
  if ($('#memory')) $('#memory').value = form?.memory || 'unsure'
  if ($('#exposure')) $('#exposure').value = form?.exposure || 'unsure'
  if ($('#comparison')) $('#comparison').value = form?.rating || ''
  if ($('#changed')) $('#changed').checked = !!form?.changed
  if ($('#help')) $('#help').checked = !!form?.help
  if (form?.help && $('#transcript')) {
    $('#transcript').hidden = false
    $('[data-act="transcript"]')?.remove()
  }
  for (const choice of $$('[name="confidence"]')) choice.checked = choice.value === form?.confidence
}
// A reload cannot wait behind a previous save. Hand the last edit to the
// replacement page in this tab, without writing an answer into the URL.
const reloadKey = 'studio-reload-draft'
let handoff
function rememberReload() {
  if (!run || !$('#answer')) return
  const sending = pendingDraft?.target === run ? pendingDraft.fingerprint : null
  if (!sending && !pendingCopy()) return
  try {
    const draft = formData()
    const value = JSON.stringify({ ...ref(), draft, sending })
    sessionStorage.setItem(reloadKey, value)
    handoff = { target: run, fingerprint: JSON.stringify(draft), value }
  } catch {}
}
function finishHandoff(target, fingerprint) {
  // A second suspension can replace the handoff while the first write is in flight.
  if (handoff?.target !== target || handoff.fingerprint !== fingerprint) return
  try {
    if (sessionStorage.getItem(reloadKey) === handoff.value) sessionStorage.removeItem(reloadKey)
  } catch {}
  handoff = null
}
function restoreDraft() {
  clearTimeout(draftTimer)
  showForm(run?.form)
  lastDraft = JSON.stringify(formData())
  let previous
  try {
    previous = JSON.parse(sessionStorage.getItem(reloadKey))
    sessionStorage.removeItem(reloadKey)
  } catch {
    return
  }
  if (!previous || previous.id !== run?.id || !previous.draft) return
  if (JSON.stringify(previous.draft) === lastDraft) return
  const inFlightSaved = previous.sending === lastDraft && previous.draftVersion + 1 === run.draftVersion
  if (
    !$('#answer') ||
    previous.rev !== run.rev ||
    (!inFlightSaved && previous.draftVersion !== run.draftVersion)
  ) {
    showCopy(previous.draft)
    return
  }
  $('#answer').value = previous.draft.text
  showForm(previous.draft)
  scheduleDraft()
}
function lockDraft(locked) {
  for (const el of $$('#answer, #help, [name="confidence"], #memory, #exposure, #comparison, #changed'))
    el.disabled = locked
}
function scheduleDraft() {
  clearTimeout(draftTimer)
  if ($('#draftstatus')) $('#draftstatus').textContent = 'Saving…'
  draftTimer = setTimeout(() => saveDraft().catch(reportProblem), 400)
}
// Serialize edits, including an edit that arrives while a previous save is on the wire.
let pendingDraft = null,
  refreshingStep = null
async function saveDraft(keepalive = false) {
  clearTimeout(draftTimer)
  const target = run
  while (target && target === run && !target.finished && $('#answer')) {
    if (pendingDraft?.target === target) {
      await pendingDraft.promise
      continue
    }
    const form = formData(),
      fingerprint = JSON.stringify(form)
    if (fingerprint === lastDraft) {
      if ($('#draftstatus')) $('#draftstatus').textContent = 'Draft saved'
      break
    }
    const request = { target, fingerprint, promise: api('draft', { ...ref(), ...form }, keepalive) }
    pendingDraft = request
    try {
      const saved = await request.promise
      if (target === run) {
        lastDraft = fingerprint
        target.draftVersion = saved.draftVersion
        target.draft = form.text
        // Keep only the fields accepted for this step, exactly as a later view returns them.
        target.form = saved.form
        finishHandoff(target, fingerprint)
      }
    } finally {
      if (pendingDraft === request) pendingDraft = null
    }
  }
}
function pendingCopy() {
  const draft = formData()
  if (!$('#answer') || JSON.stringify(draft) === lastDraft) return null
  return draft
}
function showCopy(copy) {
  modal(
    'Another tab saved first',
    `<p>The saved version is intact. Here are your unsaved changes from this tab. Copy anything you want to keep before closing this message.</p>
 ${recoveredDraft(copy)}
 ${button('close', 'Got it', '', 'primary')}`,
  )
}
async function reportProblem(error) {
  if (error.code !== 'revision_conflict') {
    if ($('#draftstatus') && pendingCopy()) $('#draftstatus').textContent = 'Unsaved changes'
    toast(error.message)
    return
  }
  if (refreshingStep) return refreshingStep
  if (run?.id !== error.id) {
    toast(error.message)
    return
  }
  const target = run
  clearTimeout(draftTimer)
  refreshingStep = (async () => {
    try {
      if (voice) await endCall().catch(() => {})
      const saved = await api('view', { id: target.id })
      const updated = saved.mode === 'baseline' && saved.finished ? await api('state') : null
      if (run !== target) return
      if (updated) data = updated
      else if (saved.mode === 'baseline') data.academy = saved.academy
      const copy = pendingCopy()
      stop()
      run = saved
      part = []
      draw()
      if (copy) showCopy(copy)
      else toast('Updated from the latest step saved in another tab.')
    } catch (e) {
      toast(e.message)
    } finally {
      refreshingStep = null
    }
  })()
  return refreshingStep
}
async function leave() {
  if (chatBusy) throw Error('Wait for the tutor’s reply before continuing.')
  lockDraft(true)
  if (voice) await endCall()
  stop()
  try {
    await saveDraft(true)
    if (run && !run.finished) await api('pause', ref())
  } catch (e) {
    if (e.code !== 'revision_conflict') throw e
    const copy = pendingCopy()
    if (copy) showCopy(copy)
    else toast('Another tab saved a newer step.')
  }
}

// One id per attempt, even when restarting voice on the same lesson step.
let latestVoiceId

function callUI(on) {
  const controls = $('#callcontrols')
  if (!controls) return
  const mute = voice?.ready ? button('mute', 'Mute', 'MicOff', 'secondary') : ''
  controls.innerHTML = on
    ? '<div class="wrap">' + mute + button('end', 'End voice', 'PhoneOff', 'danger') + '</div>'
    : button('voice', 'Start voice', 'Mic', 'secondary wide')
  $('#chat').disabled = on
}

function sameVoiceStep(v) {
  return (
    run === v.run && run.id === v.ref.id && run.rev === v.ref.rev && run.stage === v.stage && !run.finished
  )
}

function activeVoice(v) {
  if (voice !== v || v.stopping) return false
  if (!document.hidden && sameVoiceStep(v)) return true
  // Visibility or navigation can change before the corresponding event runs.
  endCall().catch(() => {})
  return false
}

function stopVoiceTrack(track) {
  try {
    track.stop()
  } catch {}
}

function clearVoice(v) {
  if (!v || v.stopping) return
  v.stopping = true
  v.cancel()
  clearTimeout(v.timer)
  clearTimeout(v.deadline)
  if (v.pc) v.pc.ontrack = v.pc.onconnectionstatechange = null
  if (v.mic) v.mic.onended = null
  v.stream?.getTracks().forEach(stopVoiceTrack)
  if (v.remote) stopVoiceTrack(v.remote)
  try {
    v.channel?.close()
  } catch {}
  try {
    v.pc?.close()
  } catch {}
  if (v !== voice) return
  voice = null
  const out = $('#stream')
  if (out) out.srcObject = null
  if (sameVoiceStep(v)) {
    stateText('On demand')
    callUI(false)
  }
}

function voiceFailed(v, why) {
  if (!activeVoice(v)) return
  endCall().catch(() => {})
  toast(why)
}

function voiceMessages(v, s) {
  if (latestVoiceId !== v.ref.voiceId || !sameVoiceStep(v) || (s.voiceId && s.voiceId !== v.ref.voiceId))
    return
  messages(s.items)
  if (s.notice) toast(s.notice)
}

async function poll(v) {
  if (!activeVoice(v)) return
  v.timer = setTimeout(() => voiceFailed(v, 'Lost the tutor connection. Voice ended.'), 20000)
  try {
    const s = await api('poll', v.ref)
    if (!activeVoice(v)) return
    clearTimeout(v.timer)
    voiceMessages(v, s)
    if (!s.live) {
      clearVoice(v)
      return
    }
    v.timer = setTimeout(() => poll(v), 850)
  } catch (e) {
    voiceFailed(v, e.message)
  }
}

async function endCall() {
  const v = voice
  if (!v) return
  // Stop capturing synchronously, before waiting for any server or WebRTC work.
  clearVoice(v)
  if (!v.sent) return
  const stop = api('stop', v.ref, true)
  // A pending /voice may hold the server lock. Don't block navigation on it.
  if (!v.ready) {
    stop.catch(() => {})
    return
  }
  let timer
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, 12000)
    })
    const s = await Promise.race([stop.catch(() => null), timeout])
    voiceMessages(v, s || { notice: 'Voice ended. The final transcript may be incomplete.' })
  } finally {
    clearTimeout(timer)
  }
}

function voiceDeadline(v, ms) {
  clearTimeout(v.deadline)
  v.deadline = setTimeout(() => voiceFailed(v, 'Voice timed out. Try again or continue in chat.'), ms)
}

async function connectVoice(v) {
  // Chrome can grant permission after cancellation. Always handle that grant
  // here, even when startCall has already returned and another call is live.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { noiseSuppression: true, echoCancellation: true },
    video: false,
  })
  if (!activeVoice(v)) {
    stream.getTracks().forEach(stopVoiceTrack)
    return
  }
  v.stream = stream
  const mic = (v.mic = stream.getAudioTracks()[0])
  if (!mic || mic.readyState === 'ended')
    throw Error('Microphone unavailable. Check Chrome permissions or continue in chat.')
  mic.onended = () => voiceFailed(v, 'Microphone disconnected. Voice ended.')
  voiceDeadline(v, 90000)
  const pc = (v.pc = new RTCPeerConnection({ iceServers: [] }))
  v.channel = pc.createDataChannel('oai-events')
  pc.ontrack = (e) => {
    if (!activeVoice(v)) {
      stopVoiceTrack(e.track)
      return
    }
    if (v.remote && v.remote !== e.track) stopVoiceTrack(v.remote)
    v.remote = e.track
    const out = $('#stream')
    out.srcObject = new MediaStream([e.track])
    out.play().catch(() => {
      if (activeVoice(v) && v.remote === e.track) toast('Allow sound in Chrome to hear the tutor.')
    })
  }
  pc.onconnectionstatechange = () => {
    if (!activeVoice(v)) return
    if (pc.connectionState === 'connected') {
      if (v.ready) clearTimeout(v.deadline)
      stateText(mic.enabled ? 'Live voice' : 'Muted')
    } else if (pc.connectionState === 'disconnected') {
      stateText('Reconnecting…')
      voiceDeadline(v, 15000)
    } else if (['failed', 'closed'].includes(pc.connectionState)) {
      voiceFailed(v, 'Voice connection failed. Chat is still available.')
    }
  }
  pc.addTrack(mic, stream)
  const offer = await pc.createOffer()
  if (!activeVoice(v)) return
  await pc.setLocalDescription(offer)
  if (!activeVoice(v)) return
  v.sent = true
  const s = await api('voice', { ...v.ref, sdp: pc.localDescription.sdp })
  if (!activeVoice(v)) return
  if (s.voiceId && s.voiceId !== v.ref.voiceId) throw Error('Voice session changed. Please try again.')
  await pc.setRemoteDescription({ type: 'answer', sdp: s.sdp })
  if (!activeVoice(v)) return
  if (pc.connectionState === 'connected') clearTimeout(v.deadline)
  else voiceDeadline(v, 20000)
  v.ready = true
  callUI(true)
  poll(v)
}

async function startCall() {
  if (
    !desktop ||
    voice ||
    chatBusy ||
    document.hidden ||
    !run ||
    run.mode === 'baseline' ||
    run.finished ||
    run.stage === 'check'
  )
    return
  stop()
  latestVoiceId = crypto.randomUUID()
  const v = (voice = { ref: { ...ref(), voiceId: latestVoiceId }, run, stage: run.stage })
  const cancelled = new Promise((resolve) => {
    v.cancel = resolve
  })
  try {
    callUI(true)
    stateText('Connecting…')
    voiceDeadline(v, 60000)
    await Promise.race([cancelled, connectVoice(v)])
  } catch (e) {
    if (!activeVoice(v)) return
    endCall().catch(() => {})
    if (['NotAllowedError', 'NotFoundError'].includes(e.name))
      throw Error('Microphone unavailable. Check Chrome permissions or continue in chat.')
    throw e
  }
}

async function submitBaseline(action) {
  const target = run,
    ticket = pageVersion
  const deferred = action === 'defer' ? $('#deferReason')?.value.trim() : ''
  if (action === 'defer' && !deferred) throw Error('Add a short reason so the question can be revisited.')
  if (action === 'alternate' && $('#answer').value.trim())
    throw Error('Keep your answer and submit it, or clear it before changing questions.')
  if ($('#dialog').open) $('#dialog').close()
  lockDraft(true)
  try {
    await saveDraft()
    if (run !== target || ticket !== pageVersion) return
    const b = { ...ref(), ...formData(), action }
    if (deferred) b.reason = deferred
    const s = await api('submit', b)
    if (run !== target || ticket !== pageVersion) return
    if (s.finished) {
      await loadPage(openRun(target.id), ticket)
      return
    }
    run = s
    data.academy = s.academy
    draw()
    pageTop()
    if (target.academy.block !== s.academy.block) toast('Block saved. Take a break here or continue.')
  } finally {
    lockDraft(false)
  }
}

async function route(dest, replace = false) {
  const ticket = ++pageVersion
  try {
    await leave()
    if (ticket !== pageVersion) return
    const page = sections.test(dest) ? dest : 'today'
    await loadPage(page, ticket)
    if (ticket === pageVersion) rememberPage(page, replace)
  } finally {
    if (ticket === pageVersion) lockDraft(false)
  }
}
async function loadPage(page, ticket = ++pageVersion) {
  let next = await api('state')
  if (ticket !== pageVersion) return
  const current = page.startsWith('lesson/') ? await api('view', { id: page.split('/')[1] }) : null
  if (current?.mode === 'baseline' && current.finished && next.academy.pending) next = await api('state')
  if (ticket !== pageVersion) return
  data = next
  part = []
  run = current
  viewName = page
  draw()
  pageTop()
}
async function begin(unit, mode = 'lesson') {
  const ticket = pageVersion
  const s = await api('begin', { unit, mode })
  if (ticket !== pageVersion) return
  await route(openRun(s.id))
}
async function advance(action, value) {
  const target = run,
    ticket = pageVersion
  if (chatBusy) throw Error('Wait for the tutor’s reply first.')
  if (voice) await endCall()
  stop()
  await saveDraft()
  if (target !== run || ticket !== pageVersion) return
  const text = $('#answer')?.value || ''
  let b = { ...ref(), text, help: !!$('#help')?.checked || $('#transcript')?.hidden === false }
  if (run.stage === 'check') {
    b.confidence = $('input[name="confidence"]:checked')?.value
    if (action === 'pass') {
      b.text = 'I don’t recall.'
      b.confidence = 'low'
      b.passed = true
    }
    if (!b.confidence) throw Error('Choose a confidence level, or choose “I don’t recall”.')
  }
  if (action === 'rate') b.rating = value
  lockDraft(true)
  let s
  try {
    s = await api('submit', b)
  } finally {
    lockDraft(false)
  }
  if (target !== run || ticket !== pageVersion) return
  run = s
  part = []
  if (s.finished) data = await api('state')
  pulse(s.finished ? 'success' : 'selection')
  draw()
  pageTop()
  if (s.finished) toast('Saved. Next review ' + date(s.record.next) + '.')
}
function messages(items = []) {
  if (!$('#thread')) return
  for (const m of items) $('#thread').insertAdjacentHTML('beforeend', message(m))
  $('#thread').scrollTop = $('#thread').scrollHeight
}
function stateText(s) {
  if ($('#tstate')) $('#tstate').textContent = s
}
async function chat(v) {
  const text = (v || $('#chat').value).trim()
  if (!text || chatBusy || voice) return
  chatBusy = true
  $('#chat').disabled = true
  stateText('Thinking…')
  try {
    messages([{ role: 'user', text }])
    const result = await api('chat', { ...ref(), text })
    if (!v) $('#chat').value = ''
    messages([{ role: 'assistant', text: result.text }])
  } catch (e) {
    $('#thread .message:last-child')?.remove()
    throw e
  } finally {
    chatBusy = false
    if ($('#chat')) $('#chat').disabled = false
    stateText(native ? 'On device' : 'On demand')
  }
}

async function act(action, v, b) {
  switch (action) {
    case 'baseline':
      return submitBaseline(v)
    case 'deferDialog':
      return modal(
        'Leave this question unscored',
        `<p>Explain what is unclear. Your reason will stay with this item for follow-up. The comparison appears after this set.</p><textarea id="deferReason" rows="3" maxlength="1000" aria-label="Reason for deferral" placeholder="Missing information or unclear wording…"></textarea>
 <div class="wrap">${button('baseline', 'Save without a score', '', 'primary', 'defer')}${button('close', 'Cancel', '', 'plain')}</div>`,
      )
    case 'go':
      return route(v)
    case 'resume':
      return route(openRun(v))
    case 'begin':
    case 'review':
      return begin(v, action === 'review' ? 'review' : 'lesson')
    case 'pause':
      return route(run.finished ? 'progress' : 'today')
    case 'quick':
      if (due().length) return begin(due()[0].unit, 'review')
      return route('review')
    case 'advance':
    case 'rate':
    case 'pass':
      return advance(action, v)
    case 'close':
      stop()
      return $('#dialog').close()
    case 'accent':
      return insertAccent(v)
    case 'moreJournal':
      return filterJournal(data, viewName, true)
    case 'note':
      return noteModal(v)
    case 'editNote':
      return noteModal('', findNote(v))
    case 'removeNote': {
      editing = findNote(v)
      return modal(
        'Delete this note?',
        `<p>This removes the note from this workspace${store.paired ? ' and its connected devices' : ''}. Lesson scores won’t change.</p>
       <div class="quote">${html(editing.text)}</div>
       <div class="wrap">${button('deleteNote', 'Delete note', 'Trash2', 'danger')}${button('close', 'Keep note', '', 'secondary')}</div>`,
      )
    }
    case 'deleteNote': {
      await api('delete_note', { original: editing })
      return finishNote('Note deleted.')
    }
    case 'savenote': {
      const course = $('#ncourse').value,
        kind = $('#nkind').value,
        text = $('#ntext').value
      if (!text.trim()) throw new Error('Write a note before saving.')
      await api(editing ? 'edit_note' : 'note', { course, kind, text, original: editing })
      return finishNote(
        course === 'fire' && kind !== 'Technical issue' && data.academy.pending
          ? 'Saved. Fire notes appear after the baseline.'
          : 'Note saved.',
      )
    }
    case 'filter':
      reviewCourse = v
      draw()
      return
    case 'category':
      bookCategory = v
      draw()
      return
    case 'piece':
      part.push(+v)
      return builder()
    case 'drop':
      part = part.filter((x) => x !== +v)
      return builder()
    case 'clear':
      part = []
      return builder()
    case 'listen':
      return listen()
    case 'audioIssue':
      stop()
      return modal(
        'Couldn’t hear the message?',
        `<p>Check that a Spanish voice is installed. You can also try a different message. This clears this answer and records a technical issue. Your score and due date stay the same.</p>
    <div class="wrap">${button('replaceAudio', 'Replace message', '', 'primary')}${button('close', 'Keep this one', '', 'plain')}</div>`,
      )
    case 'replaceAudio': {
      const target = run,
        ticket = pageVersion
      $('#dialog').close()
      await saveDraft()
      if (run !== target || ticket !== pageVersion) return
      const saved = await api('replace_audio', ref())
      if (run !== target || ticket !== pageVersion) return
      run = saved
      draw()
      toast('Message replaced. No score recorded.')
      return
    }
    case 'transcript':
      $('#transcript').hidden = false
      b.remove()
      scheduleDraft()
      return
    case 'speak':
      speak(v, store.options.speed).catch(reportProblem)
      return
    case 'chat':
      return chat()
    case 'suggest':
      return chat(v)
    case 'voice':
      startCall().catch((e) => toast(e.message))
      return
    case 'end':
      return endCall()
    case 'mute': {
      if (!voice?.ready || !voice.stream) return
      const track = voice.stream.getAudioTracks()[0]
      track.enabled = !track.enabled
      b.innerHTML = track.enabled ? icon('MicOff') + ' Mute' : icon('Mic') + ' Unmute'
      stateText(track.enabled ? 'Live voice' : 'Muted')
      return
    }
    default:
      return settingsAction(action, v)
  }
}
document.addEventListener('click', async (e) => {
  let b = e.target.closest('button[data-act]')
  if (b?.dataset.act === 'end') {
    await endCall().catch((e) => toast(e.message))
    return
  }
  if (!b || busy || loadingHistory || b.disabled) return
  busy = true
  b.setAttribute('aria-busy', 'true')
  try {
    await act(b.dataset.act, b.dataset.val, b)
  } catch (e) {
    await reportProblem(e)
  } finally {
    busy = false
    b.removeAttribute('aria-busy')
    if (queuedHistory && data) await fromHistory()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'chat' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $('[data-act=chat]').click()
  }

  if (e.key === 'Enter' && e.target.id === 'pairing' && !e.isComposing) {
    e.preventDefault()
    $('[data-act=pairPreview]').click()
  }
})
document.addEventListener('input', (e) => {
  editEpoch++
  if (e.target.matches('#log-search,#log-course,#log-kind')) return filterJournal(data, viewName)
  if (e.target.id === 'booksearch') {
    bookFilter = e.target.value
    $('#sourcecards').innerHTML = currentScreen().filterSources()
  }
  if (e.target.id === 'mapsearch')
    for (let el of $$('.mapitem'))
      el.hidden = !el.textContent.toLowerCase().includes(e.target.value.toLowerCase())

  if (e.target.id === 'unitsearch') {
    const match = (s) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
    const filter = match(e.target.value.trim())
    for (const row of $$('#units button[data-skill]'))
      row.hidden = !match(row.textContent + ' ' + row.dataset.skill).includes(filter)
    for (const group of $$('.unitgroup')) group.hidden = !group.querySelector('button:not([hidden])')
    $('#no-units').hidden = !!$('#units button:not([hidden])')
  }
  if (e.target.matches('.lab input')) updateLab(run)
  if (e.target.matches('#answer, #help, [name="confidence"], #memory, #exposure, #comparison, #changed'))
    scheduleDraft()
})
async function fromHistory() {
  if (!data || closed) return
  if (busy) {
    queuedHistory = true
    return
  }
  if ($('#dialog').open) $('#dialog').close()
  const ticket = ++pageVersion
  queuedHistory = false
  loadingHistory = ticket
  const dest = urlPage()
  try {
    await leave()
    if (ticket === pageVersion) await loadPage(dest, ticket)
  } catch (e) {
    if (ticket === pageVersion) {
      toast(e.message)
      rememberPage(viewName, true)
    }
  } finally {
    if (loadingHistory === ticket) {
      loadingHistory = 0
      lockDraft(false)
    }
  }
}
window.addEventListener('popstate', fromHistory)

$('#skip').addEventListener('click', (e) => {
  e.preventDefault()
  $('#main')?.focus()
})
let lastActivity = Date.now(),
  bootstrapRetry = false,
  starting = false
for (const name of ['click', 'keydown', 'scroll', 'touchstart'])
  window.addEventListener(name, () => (lastActivity = Date.now()), { passive: true })
function suspend() {
  if (!store || closed) return
  if ($('#dialog.secret')?.open) $('#dialog').close()
  if (voice) endCall().catch(() => {})
  if (native && chatBusy) system('cancelTutor').catch(() => {})
  stop()
  rememberReload()
  const active = run
  saveDraft(true)
    .then(() => {
      if (active && run === active && !run.finished && !busy) return api('pause', ref())
    })
    .then(() => {
      if (store.db?.link?.dirty) return store.sync()
    })
    .catch(reportProblem)
}
function safeToLoad() {
  return (
    !!data &&
    !closed &&
    !chatBusy &&
    !voice &&
    !loadingHistory &&
    !pendingDraft &&
    !pendingCopy() &&
    !$('#chat')?.value &&
    !$('[data-playing=true]') &&
    !refreshingStep &&
    !$('#dialog[open]:not(:has(#syncmessage))') &&
    (!busy || !!$('#syncmessage'))
  )
}
async function refresh(reset) {
  let page = reset ? 'today' : viewName
  try {
    await loadPage(page)
  } catch (e) {
    if (!page.startsWith('lesson/')) throw e
    page = 'today'
    await loadPage(page)
  }
  rememberPage(page, true)
}
// A native/IndexedDB write can complete after the user has started typing.
// Only replace a screen from a background refresh if it stayed untouched for
// the entire read. The editor's revision checks handle overlapping answers.
let refreshTimer,
  editEpoch = 0
function afterRemote(delay = 0) {
  if (!data || closed) return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => refreshVisible().catch(reportProblem), delay)
}
async function refreshVisible() {
  if (!data || closed || document.hidden) return
  if (!safeToLoad()) return afterRemote(800)
  if (viewName.startsWith('practice/')) return
  const start = editEpoch,
    target = run,
    ticket = pageVersion
  const next = await api('state')
  const version = store.version
  let current = target
  if (target) {
    try {
      current = await api('view', { id: target.id })
    } catch (e) {
      if (!store.db.document.record.runs.some((r) => r.id === target.id)) current = null
      else throw e
    }
  }
  if (!data || closed || pageVersion !== ticket || target !== run) return
  if (!safeToLoad() || start !== editEpoch || version !== store.version) return afterRemote(800)
  if (
    target &&
    current &&
    current.rev === target.rev &&
    current.draftVersion === target.draftVersion &&
    current.draft === target.draft &&
    JSON.stringify(current.form) === JSON.stringify(target.form) &&
    current.finished === target.finished &&
    current.record?.plays === target.record?.plays &&
    JSON.stringify(current.messages) === JSON.stringify(target.messages)
  ) {
    data = next
    return
  }
  if (!target && JSON.stringify(data) === JSON.stringify(next)) return
  if (!target && document.activeElement?.matches('input,textarea,select')) return afterRemote(1000)
  const y = window.scrollY
  const fields = ['log-search', 'log-course', 'log-kind', 'unitsearch', 'mapsearch']
    .map((id) => [id, document.getElementById(id)?.value])
    .filter(([, val]) => val)
  data = next
  if (target) {
    stop()
    part = []
    run = current
    if (!current) {
      viewName = 'today'
      rememberPage(viewName, true)
    }
  }
  draw()
  for (const [id, value] of fields) {
    const field = document.getElementById(id)
    if (field) {
      field.value = value
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  if (!target || current?.rev === target.rev) window.scrollTo(0, y)
  else pageTop()
  if (!store.problem) toast('Updated from the latest saved copy.')
}
async function prepare() {
  if (chatBusy) throw Error('Wait for the tutor’s reply before switching workspaces.')
  if (voice) await endCall()
  stop()
  await saveDraft()
}
async function closeApp() {
  try {
    await leave()
    await store.sync()
    await local('quit')
  } finally {
    lockDraft(false)
  }
  closed = true
  $('#dialog').close()
  practice.unmount()
  $('#app').innerHTML = '<div class="splash">Studio closed. Use the shortcut to reopen it.</div>'
  run = null
  data = null
  clearTimeout(clockTimer)
  clearTimeout(store.timer)
}
async function bootstrap() {
  if (starting || !desktop || !store.canBootstrap) return
  starting = true
  try {
    const { pairing } = await local('bootstrap')
    if (!pairing) return
    const candidate = await store.previewPair(pairing)
    if (!store.canBootstrap || (data && !safeToLoad())) return
    await store.connect(candidate)
    if (data) afterRemote()
    bootstrapRetry = false
  } catch (e) {
    bootstrapRetry = true
    toast('Couldn’t load the desktop workspace. Reconnect or reopen the shortcut before starting new work.')
  } finally {
    starting = false
  }
}
// Playa's greeting and study day change on whole hours. This timer also
// runs on an idle dashboard, independently of sync and the study timer.
const hourMs = 3600000
let clockHour, clockTimer
function checkClock() {
  if (!data || closed || document.hidden) return
  const now = Date.now()
  const hour = Math.floor(now / hourMs)
  if (clockHour === hour) return
  clockHour = hour
  clearTimeout(clockTimer)
  clockTimer = setTimeout(checkClock, (hour + 1) * hourMs - now)
  const newDay = data.date !== timestamp(now).slice(0, 10)
  if (newDay) {
    // Use the scheduler's ordering and held reviews, without reading storage
    // or replacing an editor's snapshot with unrelated incoming changes.
    const { date, cards, pilot, meter } = request(store.catalog, store.db.document.record, 'state', {}, now)
    Object.assign(data, { date, cards, pilot, meter })
  }
  if (newDay || viewName === 'today') currentScreen().refreshClock(newDay)
}
function resume() {
  if (!data || closed || document.hidden) return
  checkClock()
  if (bootstrapRetry && store.canBootstrap && safeToLoad()) bootstrap().catch(reportProblem)
  if (store.paired) store.sync()
  if (safeToLoad()) afterRemote()
}
// Only the local helper needs to know this window is still open. An inactive
// tab must not accrue study time, contact the tutor or keep cloud sync busy.
let desktopUnavailable = false
async function checkDesktop() {
  if (!desktop || closed) return
  try {
    const status = await local('status')
    if (!closed) showTestFlight(status.testFlight ?? null)
    desktopUnavailable = false
  } catch (error) {
    if (!closed && !document.hidden && !desktopUnavailable) {
      desktopUnavailable = true
      toast(error.message)
    }
  }
}
window.addEventListener('pagehide', suspend)
window.addEventListener('pageshow', (e) => {
  if (e.persisted) resume()
})
window.addEventListener('online', resume)
window.addEventListener('studio-resume', resume)
window.addEventListener('studio-pause', suspend)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return suspend()
  checkDesktop()
  resume()
})
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (store?.options.theme === 'system') setAppearance('system', store.options.reading)
})
async function boot() {
  document.body.classList.toggle('native', native)
  if ('speechSynthesis' in window && !native) speechSynthesis.getVoices()
  const response = await fetch('./data/catalog.json')
  if (!response.ok) throw new Error('Course material is unavailable. Reopen Studio to try again.')
  const catalog = await response.json()
  store = await new Workspace(catalog, await openStorage(), {
    onStatus: showStatus,
    onRemote: afterRemote,
    canReceive: safeToLoad,
  }).init()
  setAppearance(store.options.theme, store.options.reading)
  if (native) tutorReady = (await system('tutorAvailable').catch(() => ({}))).available === true
  practice = createPractice({
    scenes: catalog.scenes,
    speak: (value, rate = 1) => speak(value, rate * store.options.speed),
    stop,
    icon,
    escape: html,
    go: (dest) => route(dest).catch(reportProblem),
    toast,
  })
  settingsAction = controls({ store, refresh, prepare, closeApp, openLibrary: () => route('library') })
  const paired = store.paired
  if (!paired) await bootstrap()
  viewName = urlPage()
  await refresh(false)
  checkClock()
  if (paired) store.sync()
  setInterval(() => {
    if (run && !run.finished && !document.hidden && (voice || Date.now() - lastActivity < 95000))
      api('touch', ref()).catch(() => {})
  }, 25000)
  setInterval(() => {
    if (Date.now() - lastActivity < 300000) resume()
    else checkClock()
  }, 45000)
  if (desktop) {
    checkDesktop()
    setInterval(checkDesktop, 300000)
  }
  ensureOffline()
}
boot().catch((e) => {
  $('#app').innerHTML =
    `<div class="splash"><img src="${artwork('mark')}" alt="" width="52" height="52"><h1>Study Studio</h1><p role="alert">${html(e.message)}</p><button type="button" id="retry" class="primary">Try again</button></div>`
  $('#retry').addEventListener('click', () => location.reload())
})
