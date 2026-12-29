import {
  $,
  $$,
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
import { screens } from './screens.mjs'
import { controls } from './settings.mjs'
import { createPractice } from './practice.mjs'
import { updateLab } from './labs.mjs'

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
  /^(?:today|courses|es|fire|review|progress|library|map|practice(?:\/[0-9])?|lesson\/[a-f0-9]{20})$/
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
function noteModal(v) {
  let choice = v || run?.course || viewName
  modal(
    'Add a note',
    `<p>Capture a real exchange, a question or a problem. Notes never change a score.</p>
 <label>Course<select id="ncourse">${list(courses, (k) => `<option value="${k}" ${choice === k ? 'selected' : ''}>${labels[k]}</option>`)}</select></label>
 <label>Type<select id="nkind">${list(['Learning note', 'Field report', 'Technical issue', 'Question'], (k) => `<option ${v === 'es' && k === 'Field report' ? 'selected' : ''}>${k}</option>`)}</select></label>
 <textarea aria-label="Note" id="ntext" rows="4" maxlength="1500" placeholder="Leave out names and sensitive details."></textarea>
 ${button('savenote', 'Save note', 'Check', 'primary')}`,
  )
}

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
  if (run) restoreDraft()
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
function rememberReload() {
  if (!run || !$('#answer')) return
  const sending = pendingDraft?.target === run ? pendingDraft.fingerprint : null
  if (!sending && !pendingCopy()) return
  try {
    sessionStorage.setItem(reloadKey, JSON.stringify({ ...ref(), draft: formData(), sending }))
  } catch {}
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
        const { text, ...fields } = form
        target.form = fields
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
    `<p>The saved version is intact. Here is your unsaved answer from this tab. Copy anything you want to keep before closing this message.</p>
 <textarea aria-label="Unsaved answer" rows="4" readonly>${html(copy.text)}</textarea>
 <p>${copy.help ? 'Help used' : 'No help marked'}${copy.confidence ? ' · ' + html(copy.confidence) + ' confidence' : ''}</p>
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
    case 'note':
      return noteModal(v)
    case 'savenote': {
      await api('note', { course: $('#ncourse').value, kind: $('#nkind').value, text: $('#ntext').value })
      $('#dialog').close()
      toast('Note saved.')
      if (viewName === 'progress') await loadPage('progress')
      return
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
function afterRemote() {
  if (!data || closed) return
  refresh(false)
    .then(() => toast('Updated from your other device.'))
    .catch(reportProblem)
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
    if (data) await refresh(true)
    bootstrapRetry = false
  } catch (e) {
    bootstrapRetry = true
    toast('Couldn’t load the desktop workspace. Reconnect or reopen the shortcut before starting new work.')
  } finally {
    starting = false
  }
}
function resume() {
  if (!data || closed || document.hidden) return
  if (bootstrapRetry && store.canBootstrap && safeToLoad()) bootstrap().catch(reportProblem)
  if (store.paired) store.sync()
  if (
    !run &&
    !viewName.startsWith('practice/') &&
    safeToLoad() &&
    !document.activeElement?.matches('input,textarea,select')
  ) {
    api('state')
      .then((next) => {
        if (
          !run &&
          data &&
          safeToLoad() &&
          !viewName.startsWith('practice/') &&
          JSON.stringify(next) !== JSON.stringify(data)
        ) {
          data = next
          draw()
        }
      })
      .catch(reportProblem)
  }
}
window.addEventListener('pagehide', suspend)
window.addEventListener('pageshow', (e) => {
  if (e.persisted) resume()
})
window.addEventListener('online', resume)
window.addEventListener('studio-resume', resume)
window.addEventListener('studio-pause', suspend)
document.addEventListener('visibilitychange', () => (document.hidden ? suspend() : resume()))
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (store?.options.theme === 'system') setAppearance('system')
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
  setAppearance(store.options.theme)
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
  if (paired) store.sync()
  setInterval(() => {
    if (run && !run.finished && !document.hidden && (voice || Date.now() - lastActivity < 95000))
      api('touch', ref()).catch(() => {})
  }, 25000)
  setInterval(() => {
    if (Date.now() - lastActivity < 300000) resume()
  }, 45000)
  if (desktop)
    setInterval(() => {
      if (!closed && !document.hidden) local('status').catch((e) => toast(e.message))
    }, 300000)
  if (!desktop && !native && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .catch(() => toast('Offline installation did not finish. Reload while connected to try again.'))
  }
}
boot().catch((e) => {
  $('#app').innerHTML =
    `<div class="splash"><img src="./mark.svg" alt="" width="52" height="52"><h1>Study Studio</h1><p role="alert">${html(e.message)}</p><button type="button" id="retry" class="primary">Try again</button></div>`
  $('#retry').addEventListener('click', () => location.reload())
})
