// A practice session lives only in this view. It never writes a lesson, grade or review.
// Tiny illustrations identify the settings without loading any external resources.
const places = {
  ES03: ['Corner shop', 'Shopkeeper', '#b6dfd8', `
    <path fill="#fbf6de" d="M27 22h10v5c0 4 6 5 6 11v14q0 3-3 3H24q-3 0-3-3V38c0-6 6-7 6-11z"/>
    <path fill="#3f9e9d" d="M24 36q4-2 8 0t8 0v14q0 2-2 2H26q-2 0-2-2z"/>
    <path fill="#195b53" d="M26 16h12v7H26zM21 39h22v9H21z"/>
    <path fill="#fff1b6" d="M29 43q4-4 6 0-3 5-6 0"/>
    <path fill="#f9ae42" d="M40 44a10 10 0 1 0 13 10z"/>
    <path stroke="#fff0c3" stroke-width="1.5" d="m40 44 13 10m-7-5-7 9m7-9v10"/>`],
  ES04: ['Lunch counter', 'Vendor', '#ffdfb6', `
    <path fill="#18534c" d="m31 16 21 7-8 30-23-7z"/>
    <path fill="#f9f6df" d="m34 21 13 5-2 8-14-5z"/>
    <path stroke="#8dc1a4" stroke-width="3" stroke-dasharray="3,2" d="m30 33 15 5m-16-1 15 5m-16-1 15 5"/>
    <rect x="8" y="34" width="28" height="18" rx="3" fill="#bd532c"/>
    <path stroke="#ffe7a5" stroke-width="3" d="M8 40h28m-24 7h8"/>`],
  ES06: ['Shuttle stop', 'Attendant', '#c4e1d0', `
    <path fill="#267b72" d="M9 27q0-5 6-5h29q4 0 6 6l6 12v9H9z"/>
    <path fill="#fff8d9" d="M13 27h8v10h-8zm11 0h8v10h-8zm11 0h4v10h-4zm7 0h4l5 10h-9z"/>
    <path fill="#ffc05b" d="M9 40h47v5H9z"/>
    <circle cx="20" cy="49" r="6" fill="#163f40"/><circle cx="46" cy="49" r="6" fill="#163f40"/>
    <circle cx="20" cy="49" r="2" fill="#f9edcb"/><circle cx="46" cy="49" r="2" fill="#f9edcb"/>`],
  ES08: ['Taxi stand', 'Driver', '#f9d7ae', `
    <path fill="#206356" d="M25 18h13v6H25z"/>
    <path fill="#da6b32" d="m8 38 9-3 7-12h17l7 12 9 4v10H8z"/>
    <path fill="#fff2d3" d="M10 41h45v4H10zM21 35l5-9h5v9zm13-9h5l5 9H34z"/>
    <circle cx="19" cy="49" r="6" fill="#163f40"/><circle cx="46" cy="49" r="6" fill="#163f40"/>
    <circle cx="19" cy="49" r="2" fill="#f9edcb"/><circle cx="46" cy="49" r="2" fill="#f9edcb"/>`],
  ES09: ['Ride booking', 'Dispatcher', '#beddd5', `
    <path fill="#703e31" d="M26 20Q12 14 8 33t13 4m17-17q14-6 18 13T43 37"/>
    <path fill="#d78649" d="M17 34q0-17 15-17t15 17v7q0 12-15 12T17 41z"/>
    <path fill="#fff1d6" d="M30 18h4l2 17q10 4 6 11t-10 5q-7 2-10-5t6-11z"/>
    <path fill="#173f3b" d="M27 38q5-3 10 0l-5 6z"/><circle cx="25" cy="31" r="2"/><circle cx="39" cy="31" r="2"/>
    <path fill="#c8523f" d="M29 45h6v5q-3 6-6 0z"/>`],
  ES12: ['Terrace', 'Host', '#b9e0e5', `
    <path stroke="#73472d" stroke-width="3" d="M32 13v40m-8 0h16"/>
    <path fill="#d45f36" d="M8 31q4-16 24-16t24 16z"/>
    <path fill="#fff6d9" d="M19 31q4-14 13-16l-5 16zm26 0q-4-14-13-16l5 16z"/>
    <path fill="#164f47" d="M18 38h28v4H18zm-6 5h11v3H12zm30 0h10v3H42z"/>
    <path stroke="#164f47" stroke-width="2.5" d="M15 45v7m35-7v7M12 38v7m40-7v7"/>`],
  ES13: ['Vet clinic', 'Receptionist', '#ffe0c5', `
    <rect x="22" y="16" width="20" height="15" rx="5" fill="none" stroke="#22574e" stroke-width="4"/>
    <rect x="11" y="23" width="42" height="29" rx="6" fill="#28736b"/>
    <path fill="#fff8db" d="M29 29h6v6h6v6h-6v6h-6v-6h-6v-6h6z"/>`],
  ES18: ['Evening plans', 'Friend', '#c9dfbd', `
    <path stroke="#376056" stroke-width="2" fill="none" d="M22 25c5-6-6-5 0-12m7 12c5-6-6-5 0-12"/>
    <path stroke="#d26935" stroke-width="4" fill="none" d="M40 31h5q13 0 4 10h-9"/>
    <path fill="#d26935" d="M13 28h30q0 20-9 21H22q-9-1-9-21"/>
    <path fill="#fff2cd" d="M13 28h30v4H13zM8 48h43l-5 5H13z"/>`],
  ES22: ['Delivery desk', 'Clerk', '#b5d8db', `
    <path fill="#ffe7b4" d="m12 26 19-9 21 9-20 10z"/>
    <path fill="#d8813a" d="m12 26 20 10v20L12 46z"/>
    <path fill="#a65a39" d="m52 26-20 10v20l20-10z"/>
    <path fill="#206356" d="m20 22 5-2 21 9v7l-5 2v-7z"/>
    <path fill="#fff7da" d="m16 36 9 4v6l-9-4z"/>`],
  ES24: ['Training centre', 'Receptionist', '#f7d5bc', `
    <path fill="#277068" d="M16 28V17h24v11z"/>
    <path fill="#ffedc4" d="M19 20h18v5H19z"/>
    <path fill="#b65c32" d="M11 28h42v24H11z"/>
    <path fill="#fbe6bd" d="M8 27h48v5H8zM17 36h12v16H17zm18 0h12v10H35z"/>
    <path fill="#245b53" d="M19 38h8v14h-8zm18 0h8v6h-8z"/>`]
}

function setting(scene) {
  const [place, role, sky, drawing] = Object.hasOwn(places,scene.lesson) ? places[scene.lesson] :
    ['Playa', 'Partner', '#badfda', '']
  const art = `<svg class="practice-art" aria-hidden="true" focusable="false" viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="32" fill="${sky}"/><circle cx="44" cy="17" r="9" fill="#ffefae"/>
    <ellipse cx="32" cy="52" rx="20" ry="3" fill="#244d46" opacity=".18"/>${drawing}</svg>`
  return {place, role, art}
}

const newTurn = () => ({tried: [], selected: null, heard: false, reveal: null, meaning: false})
const newScene = () => ({finished: [], turn: newTurn()})

export function createPractice({scenes, speak, stop, icon, escape: esc, go, toast}) {
  const sessions = new Map()
  let listenFirst = false, root = null, current = -1, sound = null

  function indexFor(route) {
    const index = /^practice\/(0|[1-9]\d*)$/.exec(route)?.[1]
    return index !== undefined && Number(index) < scenes.length ? Number(index) : -1
  }

  function session(index) {
    if (!sessions.has(index)) sessions.set(index, newScene())
    return sessions.get(index)
  }

  // Only catalog text is passed to the speech callback. Never embed hidden lines in the DOM.
  const btn = (key, label, style = 'link', attrs = '') =>
    `<button type="button" class="practice-${style}" data-practice="${key}" ${attrs}>${label}</button>`
  const play = (key, label, accessible, style = 'sound') =>
    btn(`play-${key}`, `${icon('Volume2',18)}${label}`, style, `aria-label="${esc(accessible)}"`)
  const mode = () => btn('mode', `${icon('Headphones',17)}Listen first<span aria-hidden="true"></span>`,
    'mode', `role="switch" aria-checked="${listenFirst}"`)
  const nav = (route, text) => `<div class="practice-nav">
    ${btn(route, icon('ChevronLeft',17)+text)}${mode()}</div>`
  const scroller = (heading, content) => `<details class="practice-history">
    <summary>${heading}</summary>${content}</details>`
  const spanish = (value) => `<span lang="es-MX">${esc(value)}</span>`

  function chooser() {
    const cards = scenes.map((scene, index) => {
      const {art, place} = setting(scene)
      const progress = sessions.get(index), total = scene.turns.length
      const done = progress?.finished.length === total
      const status = done ? 'View recap' : progress ? `Resume turn ${progress.finished.length+1}` : `${total} turns`
      return btn(`open-${index}`, `${art}
        <span><span class="practice-kicker">${place}</span><strong>${esc(scene.title)}</strong>
        <span class="practice-meta">${done ? icon('CircleCheck',15) : ''}${status}</span></span>
        ${icon('ChevronRight',18)}`, 'card')
    }).join('')
    return `${nav('es','Español')}
      <header class="practice-intro"><span class="practice-kicker">Playa del Carmen</span>
        <h1>Conversation practice</h1>
        <p>${listenFirst ? 'Hear each line before choosing a reply. You can reveal the words anytime.' :
          'Read or listen, then choose what to say. Turn on Listen first to hide the words.'}</p>
      </header>
      <div class="practice-grid">${cards}</div>
      <p class="practice-caption">Your place in each scene lasts for this session. Practice never changes lesson progress or review dates.</p>`
  }

  function prompt(line, role, turn) {
    const visible = turn.reveal ?? !listenFirst
    return `<div class="practice-prompt">
      <h2 class="practice-kicker" tabindex="-1" data-practice-anchor="prompt">${role}</h2>
      ${visible ? `<p class="practice-say">${spanish(line.say)}</p>` :
        `<p class="practice-hidden">${icon('AudioLines',28)}${turn.heard ? 'Listen again at your own pace.' : 'Listen for the key detail.'}</p>`}
      ${visible && turn.meaning ? `<p class="practice-meaning">${esc(line.meaning)}</p>` : ''}
      <div class="practice-tools">
        ${play('prompt', turn.heard ? 'Replay' : 'Listen', turn.heard ? 'Replay the line' : 'Listen to the line', 'listen')}
        ${btn('play-slow', icon('RotateCcw',16)+'Slower', 'slow', 'aria-label="Slower playback"')}
      </div>
      <div class="practice-caption-tools">
        ${btn('text', `${icon(visible?'EyeOff':'Eye',16)}${visible?'Hide':'Show'} text`, 'transcript', `aria-expanded="${visible}"`)}
        ${visible ? btn('meaning', `${icon('Languages',16)}${turn.meaning?'Hide meaning':'Meaning'}`,
          'transcript', `aria-expanded="${turn.meaning}"`) : ''}
      </div>
    </div>`
  }

  function replies(line, role, turn, last) {
    const chosen = line.options[turn.selected]
    if (chosen) {
      const nextLabel = chosen.ok ? (last ? 'Finish scene' : 'Next turn') : 'Try another reply'
      return `<div class="practice-outcome">
        <h2 class="practice-kicker" tabindex="-1" data-practice-anchor="feedback">Your reply</h2>
        <div class="practice-bubble practice-mine">${spanish(chosen.reply)}${play('mine','','Hear your reply')}</div>
        <h3 class="practice-kicker">${role}</h3>
        <div class="practice-bubble">${spanish(chosen.response)}${play('response','','Hear the response')}</div>
        <div class="practice-note ${chosen.ok?'practice-success':'practice-retry'}">
          ${icon(chosen.ok ? 'CircleCheck' : 'RotateCcw',19)}
          <p>${esc(chosen.note)}</p></div>
        ${btn('advance', nextLabel+icon('ArrowRight',18), 'primary')}
      </div>`
    }
    if (!turn.heard && !(turn.reveal ?? !listenFirst)) {
      return `<div class="practice-gate">${icon('MessageCircle',24)}
        <p>Listen or show the text to see your replies.</p></div>`
    }
    return `<div class="practice-choices">
      <h2 class="practice-kicker" tabindex="-1" data-practice-anchor="options">What would you say?</h2>
      ${line.options.map((option, i) => {
        const tried = turn.tried.includes(i)
        return btn(`pick-${i}`, `<span class="practice-marker" aria-hidden="true">${String.fromCharCode(65+i)}</span>
          ${spanish(option.reply)}${tried?'<span class="practice-tried">Tried</span>':''}`,
          'option', tried ? 'disabled' : '')
      }).join('')}
      <p class="practice-caption">Say your reply aloud before choosing.${line.options.filter(option => option.ok).length > 1 ? ' Several replies work here.' : ''}</p>
    </div>`
  }

  function history(scene, finished, complete) {
    if (!finished.length) return ''
    const {role} = setting(scene)
    const rows = finished.map((attempts, i) => {
      const line = scene.turns[i], choice = attempts.at(-1), answer = line.options[choice]
      const alternatives = line.options.filter((other, key) => other.ok && key !== choice)
      return `<li>
        <div class="practice-meta">Turn ${i+1} · ${attempts.length===1?'First try':'After a retry'}</div>
        <div class="practice-log"><div><b>${role}</b>${spanish(line.say)}
          <p>${esc(line.meaning)}</p></div>${play(`log-${i}-say`,'',`Hear turn ${i+1}`)}</div>
        <div class="practice-log"><div><b>You</b>${spanish(answer.reply)}</div>
          ${play(`log-${i}-reply`,'',`Hear your reply in turn ${i+1}`)}</div>
        <div class="practice-log"><div><b>${role}</b>${spanish(answer.response)}</div>
          ${play(`log-${i}-response`,'',`Hear the response in turn ${i+1}`)}</div>
        ${complete && attempts.length > 1 ? `<p class="practice-hint">You first chose ${spanish('“'+line.options[attempts[0]].reply+'”')}
          <br>${esc(line.options[attempts[0]].note)}</p>` : ''}
        ${complete && alternatives.length ? `<p class="practice-hint practice-alt">Another way to say it<br>${spanish(alternatives[0].reply)}</p>` : ''}
      </li>`
    }).join('')
    const list = `<ol class="practice-logbook">${rows}</ol>`
    return complete ? `<h2 class="practice-subhead">Your conversation</h2>${list}` : scroller('Earlier turns', list)
  }

  function recap(scene, index, finished) {
    const first = finished.filter(tries => tries.length === 1).length
    const repaired = finished.length-first
    const next = [...scenes.keys()].map(i => (index+i+1)%scenes.length)
      .find(i => sessions.get(i)?.finished.length !== scenes[i].turns.length)
    const action = next === undefined ? btn('today', 'Back to Today'+icon('ArrowRight'), 'primary') :
      btn(`open-${next}`, 'Next scene'+icon('ArrowRight'), 'primary')
    return `<div class="practice-recap">
      ${btn('practice',icon('ChevronLeft',17)+'All scenes')}
      <div class="practice-summary">${setting(scene).art}<div>
        <div class="practice-kicker">${icon('CircleCheck',16)} Scene complete</div>
        <h1 tabindex="-1" data-practice-anchor="summary">${esc(scene.title)}</h1>
        <p>${first === 0 ? `You changed your reply on all ${finished.length} turns and got your point across.` :
          `${first} of ${finished.length} replies worked on your first try. ${repaired ?
            'You found another way to say the rest.' : 'Try saying each reply in your own words.'}`}</p>
        <p class="practice-caption">Practice only. Your review schedule stays the same.</p>
      </div></div>
      <div class="practice-actions">${action}${btn('replay',icon('RotateCcw',17)+'Replay scene','secondary')}</div>
      ${history(scene,finished,true)}
      ${btn('es',icon('BookOpen',18)+'Back to Español')}
    </div>`
  }

  function body(index) {
    if (index === -1) return chooser()
    const scene = scenes[index], {finished,turn} = session(index), count = finished.length
    const total = scene.turns.length, line = scene.turns[count]
    if (!line) return recap(scene, index, finished)
    const {role, art} = setting(scene)
    return `<div class="practice-player">
      ${nav('practice','All scenes')}
      <header class="practice-brief">${art}<div><h1>${esc(scene.title)}</h1><p>${esc(scene.setting)}</p></div></header>
      <div class="practice-meter">Turn ${count+1} of ${total}
        <span aria-hidden="true">${scene.turns.map((_,i) =>
          `<i class="${i<count?'practice-done':i===count?'practice-now':''}"></i>`).join('')}</span></div>
      <div class="practice-exchange">
        ${prompt(line, role, turn)}
        ${replies(line, role, turn, count===total-1)}
      </div>
      ${history(scene,finished,false)}
    </div>`
  }

  function render(route) {
    return `<section class="practice-root" data-practice-root>${body(indexFor(route))}</section>`
  }

  function redraw(key, isAnchor = false) {
    root.innerHTML = body(current)
    const focus = root.querySelector(`[data-practice${isAnchor?'-anchor':''}="${key}"]`)
    focus?.focus({preventScroll:true})
    // On a phone keep the choice or feedback controls in view, including the next button.
    const panel = isAnchor && focus?.closest?.('.practice-choices,.practice-outcome,.practice-prompt,.practice-summary')
    ;(panel || focus)?.scrollIntoView?.({block:'nearest'})
  }

  function clearPlayer() {
    if (!sound) return
    const {button, content, label} = sound
    sound = null
    button.innerHTML = content
    button.setAttribute('aria-label',label)
    button.removeAttribute('data-playing')
  }

  function silence() {
    if (!sound) return
    clearPlayer()
    try { Promise.resolve(stop()).catch(() => {}) } catch {}
  }

  function clipFor(key, scene, progress) {
    const {turn, finished} = progress
    const line = scene.turns[finished.length]
    if (key === 'prompt' || key === 'slow') return line?.say
    if (key === 'mine') return line?.options[turn.selected]?.reply
    if (key === 'response') return line?.options[turn.selected]?.response
    const match = /^log-(\d+)-(say|reply|response)$/.exec(key)
    if (!match || !finished[match[1]]) return
    const item = scene.turns[match[1]]
    return match[2] === 'say' ? item.say : item.options[finished[match[1]].at(-1)][match[2]]
  }

  async function playLine(button, key, scene, progress) {
    const repeat = sound?.button === button
    silence()
    if (repeat) return
    const text = clipFor(key,scene,progress)
    if (!text) return
    const token = {button, content:button.innerHTML, label:button.getAttribute('aria-label')}
    sound = token
    button.innerHTML = icon('CirclePause',18)+(key === 'prompt' || key === 'slow' ? 'Stop' : '')
    button.setAttribute('aria-label','Stop playback')
    button.setAttribute('data-playing','')
    const main = key === 'prompt' || key === 'slow'
    try {
      const result = await speak(text,key === 'slow' ? 0.8 : 1)
      if (sound !== token || result?.cancelled || result === false) return
      clearPlayer()
      if (main && !progress.turn.heard) {
        const unlock = !(progress.turn.reveal ?? !listenFirst) && progress.turn.selected === null
        progress.turn.heard = true
        redraw(unlock ? 'options' : 'play-'+key, unlock)
      }
    } catch {
      if (sound !== token) return
      clearPlayer()
      if (main && !(progress.turn.reveal ?? !listenFirst)) {
        progress.turn.reveal = true
        redraw('prompt',true)
      }
      toast('Spanish audio is unavailable. You can still practise by reading.')
    } finally {
      if (sound === token) clearPlayer()
    }
  }

  function clicked(event) {
    const button = event.target.closest('[data-practice]')
    if (!button || button.disabled || !root.contains(button)) return
    const key = button.dataset.practice
    if (current !== -1 && key.startsWith('play-')) {
      return playLine(button,key.slice(5),scenes[current],session(current))
    }
    silence()
    if (key === 'es' || key === 'practice' || key === 'today') return go(key)
    if (/^open-\d+$/.test(key) && scenes[key.slice(5)]) return go('practice/'+key.slice(5))
    if (key === 'mode') {
      listenFirst = !listenFirst
      // Update any pending scenes when resuming from the chooser.
      for (const {turn} of sessions.values()) { turn.reveal = null; turn.meaning = false }
      return redraw('mode')
    }
    if (current === -1) return
    const scene = scenes[current], progress = session(current), {turn,finished} = progress
    const line = scene.turns[finished.length]
    if (!line) {
      if (key === 'replay') {
        sessions.set(current,newScene())
        redraw('prompt',true)
      }
      return
    }
    if (key === 'text') {
      turn.reveal = !(turn.reveal ?? !listenFirst)
      turn.meaning = false
      return redraw('text')
    }
    if (key === 'meaning' && (turn.reveal ?? !listenFirst)) {
      turn.meaning = !turn.meaning
      return redraw('meaning')
    }
    if (/^pick-\d+$/.test(key) && turn.selected === null && (turn.heard || (turn.reveal ?? !listenFirst))) {
      const i = Number(key.slice(5))
      if (!line.options[i] || turn.tried.includes(i)) return
      turn.selected = i
      turn.tried.push(i)
      return redraw('feedback',true)
    }
    if (key !== 'advance' || turn.selected === null) return
    if (!line.options[turn.selected].ok) {
      turn.selected = null
      return redraw(turn.heard || (turn.reveal ?? !listenFirst) ? 'options' : 'prompt',true)
    }
    finished.push(turn.tried)
    progress.turn = newTurn()
    redraw(finished.length === scene.turns.length ? 'summary' : 'prompt', true)
  }

  function unmount() {
    silence()
    root?.removeEventListener('click',clicked)
    root = null
    current = -1
  }

  function mount(container,route) {
    unmount()
    root = container.matches?.('[data-practice-root]') ? container : container.querySelector('[data-practice-root]')
    if (!root) throw new Error('Render conversation practice before mounting it.')
    current = indexFor(route)
    root.addEventListener('click',clicked)
  }

  return {render, mount, unmount}
}
