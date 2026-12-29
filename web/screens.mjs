import { journalTabs, journal, fold } from './journal.mjs'
import {
  $,
  $$,
  artwork,
  icon,
  html,
  txt,
  labels,
  symbols,
  stages,
  score,
  source,
  stamp,
  date,
  list,
  courses,
  label,
  button,
  bare,
  go,
  pill,
  meta,
  empty,
  line,
  trail,
  title,
  syncText,
  intro,
} from './ui.mjs'
import { native, desktop } from './platform.mjs'
import { labBox } from './labs.mjs'

const memValues = [
  ['unsure', 'Unsure'],
  ['2018', 'Ontario training in 2018'],
  ['later', 'After 2018'],
  ['new', 'New to me'],
]
const exposureValues = [
  ['unsure', 'Unsure'],
  ['fresh', 'No recent help or example'],
  ['reviewed', 'I’ve reviewed something similar'],
]
const comparisons = [
  ['', 'Choose a comparison'],
  ['explained', 'Correct with a clear explanation'],
  ['correct', 'Correct on the essentials'],
  ['partial', 'Partly there'],
  ['model', 'I used the wrong explanation'],
  ['wrong', 'Missed it'],
  ['uncertain', 'I can’t judge this yet'],
]

// A stale tab can be on a different step from the saved one. Use the draft's
// fields and the original option labels, even if there was no typed answer.
export function recoveredDraft(copy) {
  const choice = (values, value) => values.find(([code]) => code === value)?.[1]
  const fields = [
    ['Confidence', copy.confidence],
    ['When you learned it', choice(memValues, copy.memory)],
    ['Recent exposure', choice(exposureValues, copy.exposure)],
    ['Comparison', copy.rating && choice(comparisons, copy.rating)],
  ]
  const details = fields.filter(([, value]) => value)
    .map(([name, value]) => `<p><b>${name}</b><br>${html(value)}</p>`).join('')
  const flag = 'changed' in copy
    ? copy.changed ? 'Marked as taught differently' : 'No change in teaching marked'
    : copy.help ? 'Help used' : 'No help marked'
  return (copy.text ? `<textarea aria-label="Unsaved answer" rows="4" readonly>${html(copy.text)}</textarea>` : '') +
    details + `<p>${flag}</p>`
}

export function screens({
  data,
  run,
  viewName,
  bookFilter,
  bookCategory,
  reviewCourse,
  store,
  practice,
  tutorReady,
}) {
  const due = () => data.cards.filter((c) => c.ready)
  const byId = (id) => data.lessons.find((s) => s.id === id)
  const next = (course) => byId(data.recommended[course])
  const section = run?.course || viewName.split('/')[0]
  const tabKey = ['es', 'fire', 'map'].includes(section) ? 'courses' : section
  function navItem(k, bar = false) {
    const isActive = k === (bar ? tabKey : section)
    const count = k === 'review' && due().length ? `<small>${due().length}</small>` : ''
    return `<button type="button" data-act="go" data-val="${k}" class="navitem ${isActive ? 'active' : ''}" ${isActive ? 'aria-current="page"' : ''}>${icon(symbols[k], bar ? 22 : 20)}<span>${labels[k]}</span>${count}</button>`
  }
  const brand = `<button class="brand" aria-label="Study Studio home" data-act="go" data-val="today"><img src="${artwork('mark')}" alt="" width="36" height="36">Studio</button>`
  function nav() {
    return `<aside id="nav">${brand}
  <nav aria-label="Study Studio">${navItem('today')}${meta('Courses')}${navItem('es')}${navItem('fire')}
  ${meta('Study tools')}${navItem('review')}${navItem('practice')}${navItem('progress')}${navItem('library')}</nav>
  <div class="navbottom">${button('settings', 'Settings', 'Settings', 'navitem')}<button class="profile" data-act="syncPanel" aria-label="Workspace and devices"><i>${store.name ? html([...store.name][0].toUpperCase()) : icon('BookOpen', 17)}</i>
   <span><strong>${html(store.name || 'Workspace')}</strong><small>${store.paired ? 'Devices' : 'Connect'}</small></span>${icon('ChevronRight', 15)}</button></div></aside>`
  }
  function topbar() {
    return `<div class="topbar">${brand}<div class="toptools">
  <button type="button" data-act="syncPanel" class="local" data-sync title="${html(store.status.message)}">${syncText(store.status)}</button>
  ${run ? '' : bare('note', 'NotebookPen', 'Add a note')}${bare('settings', 'Settings', 'Studio settings')}</div></div>`
  }
  function tabs() {
    if (run || viewName.startsWith('practice/')) return ''
    return `<nav class="tabbar" aria-label="Tabs">${list(['today', 'courses', 'review', 'practice', 'progress'], (k) => navItem(k, true))}</nav>`
  }
  const completed = (course) => data.lessons.filter((l) => l.course === course && l.completed).length
  function courseCard(course) {
    const fire = course === 'fire',
      a = data.academy,
      baseline = fire && a.pending,
      all = fire ? 80 : 28
    const n = baseline ? null : next(course),
      pending = n && data.active.find((x) => x.unit === n.id && x.mode === 'lesson')
    const heading = baseline ? 'Fire baseline' : n ? html(n.title) : 'All lessons finished'
    const description = baseline
      ? a.stage === 'compare'
        ? 'Compare your saved answer against the sources.'
        : a.legacy && !a.id
          ? html(academyBlock(a).title) +
            '. ' +
            a.legacy +
            (a.legacy === 1 ? ' earlier answer saved.' : ' earlier answers saved.')
          : html(academyBlock(a).title) + '. Start with what you remember.'
      : n
        ? html(fire && a.plan?.next?.unit === n.id ? a.plan.next.reason : n.goal)
        : 'Keep your recall fresh with a new example.'
    const progress = baseline
      ? a.stage === 'compare'
        ? `${a.compared} / ${a.total} compared`
        : a.legacy && !a.id
          ? `${a.total} remaining`
          : `${a.submitted} / ${a.total} answered`
      : `${completed(course)} / ${all} complete`
    const main = baseline
      ? button(
          a.id ? 'resume' : 'begin',
          (a.id ? 'Resume' : a.legacy ? 'Start ' + html(a.next) : 'Start baseline') + icon('ArrowRight', 17),
          '',
          'primary',
          a.id || 'academy',
        )
      : n
        ? button(
            pending ? 'resume' : 'begin',
            (pending ? 'Resume lesson' : 'Start lesson') + icon('ArrowRight', 17),
            '',
            'primary',
            pending ? pending.id : n.id,
          )
        : go(course, 'Explore lessons')
    return `<article class="course ${course}">
   <button class="landscape" data-act="go" data-val="${course}" aria-label="Open ${labels[course]}"><img src="${artwork(fire ? 'fire' : 'playa')}" alt=""></button>
   <div class="coursebody">
   <div class="between">${label(course)}<span class="muted">${baseline ? pill(a.stage === 'compare' ? 'Compare' : 'Assessment') : n ? icon('Clock3', 15) + ' ' + n.minutes + ' min' : ''}</span></div>
   <h2>${heading}</h2><p>${description}</p>
   <div class="between cardactions">${main}${button('go', progress + icon('ChevronRight', 16), '', 'link small', course)}</div></div></article>`
  }
  function sessionRow(item) {
    return `<div class="resume ${item.course}">${icon('BookmarkCheck')}<div><b>${html(item.title)}</b><small>${labels[item.course]} · ${item.mode === 'lesson' ? 'Lesson' : 'Review'} · ${stages[item.stage]}</small></div>${button('resume', 'Resume' + icon('ArrowRight', 16), '', 'primary', item.id)}</div>`
  }
  function row(c) {
    const a = data.active.find((item) => item.mode === 'review' && item.unit === c.unit)
    const desc = c.skill === 'Listening' ? 'Listen for meaning' : html(c.skill)
    return `<button class="row" data-act="${a ? 'resume' : c.ready ? 'review' : 'none'}" data-val="${a ? a.id : c.unit}" ${a || c.ready ? '' : 'disabled'}><i class="badge ${c.course}">${icon(c.skill === 'Listening' ? 'Headphones' : symbols[c.course])}</i>
  <span class="rowtitle"><strong>${html(c.title)}</strong><small>${desc} · ${html(c.reason?.startsWith('Transfer from ') ? 'Earlier practice' : c.reason)}</small></span>
  <span class="duedate">${a ? 'Resume' : c.ready ? 'Ready' : date(c.due)}</span>${a || c.ready ? icon('ChevronRight', 18) : ''}</button>`
  }
  const connectHint = () =>
    !store.paired &&
    !store.options.connectedOnce &&
    !data.recent.length &&
    !data.active.length &&
    !data.academy.id &&
    !data.notes.length
      ? `<button class="import-hint" data-act="pair">${icon('QrCode', 20)}<span>Already studying? <b>Connect your workspace</b></span>${icon('ChevronRight', 16)}</button>`
      : ''
  function home() {
    const current = data.active[0],
      up = due().slice(0, 3),
      first = up[0]
    const baseline = data.academy.pending
    const dayCount = data.recent.filter((r) => r.finished.slice(0, 10) === data.date).length
    const focus = first
      ? first.skill === 'Listening'
        ? 'Listen for the details'
        : html(first.title)
      : 'A conversation in Playa'
    const banner = current
      ? sessionRow(current)
      : dayCount && first
        ? `<div class="resume">${icon('CheckCheck', 22)}<div><b>${dayCount === 1 ? 'One activity done' : dayCount + ' activities done'} today</b><small>Keep going or come back later.</small></div>${button('quick', 'Next review', 'ArrowRight', 'secondary')}</div>`
        : ''
    return `<div class="home">${title(intro(store.name), '', date(data.date, { weekday: 'long', month: 'long', day: 'numeric' }), button('note', 'Add note', 'Plus', 'secondary'))}
  ${connectHint()}${current ? banner : `<div data-clock="completed">${banner}</div>`}
  <div class="two course-pair">${list(courses, courseCard)}</div>
  <section class="lower"><div><div class="between headrow" data-clock="heading"><h2>${up.length ? 'Suggested reviews' : 'Your reviews'}</h2>${go('review', up.length ? 'View all ' + due().length : 'Schedule')}</div>
   <div class="paper" data-clock="suggestions">${up.length ? list(up, row) : `<div class="quiet">${icon('CalendarCheck', 24)}<div><b>${data.cards.length ? 'All caught up' : 'Room for your first review'}</b><p>${data.cards.length ? 'Next check on ' + date(data.cards[0].due) + '.' : 'Finish a lesson to get a new example tomorrow.'}</p></div></div>`}</div>
  </div>
  <div><div class="between headrow"><h2>Quick practice</h2></div><div class="paper quick" data-clock="quick">
   ${first ? button('quick', `<span><b>Three-minute review</b><small>${focus}</small></span>${icon('ChevronRight')}`, 'Timer', 'row') : ''}
   ${button('go', '<span><b>Conversation</b><small>10 interactive Playa scenes</small></span>' + icon('ChevronRight'), 'AudioLines', 'row', 'practice')}
   ${button('go', baseline ? `<span><b>Baseline overview</b><small>${data.academy.compared} of ${data.academy.total} compared</small></span>${icon('ChevronRight')}` : '<span><b>Training map</b><small>Explore 72 fire subjects</small></span>' + icon('ChevronRight'), 'Map', 'row', baseline ? 'fire' : 'map')}
  </div></div></section>
  <div class="mobile-links">${go('library', 'Reference library')}${button('note', 'Add note', 'Plus', 'link')}</div></div>`
  }
  function coursesPage() {
    return (
      title(
        'Your courses',
        'Choose a lesson, or pick up where you left off.',
        'Study Studio',
        go('library', 'Library'),
      ) +
      `<div class="two course-pair">${list(courses, courseCard)}</div><h2 class="group">Explore</h2>
    <div class="paper">${list(courses, (c) => button('go', '<span class="rowtitle"><b>' + labels[c] + '</b><small>' + (c === 'es' ? 'All 28 lessons' : data.academy.pending ? 'Assessment overview' : 'All 80 lessons') + '</small></span>' + icon('ChevronRight'), symbols[c], 'row', c))}
    ${button('go', '<span class="rowtitle"><b>Reference library</b><small>Search sources and scope</small></span>' + icon('ChevronRight'), 'LibraryBig', 'row', 'library')}</div>`
    )
  }
  function start(course, n = next(course)) {
    if (!n) return go(course, 'Explore lessons')
    let r = data.active.find((a) => a.mode === 'lesson' && a.unit === n.id)
    return button(
      r ? 'resume' : 'begin',
      (r ? 'Resume' : 'Start lesson') + icon('ArrowRight', 17),
      '',
      'primary',
      r ? r.id : n.id,
    )
  }

  function curriculum(course) {
    if (course === 'fire' && data.academy.pending) return academyPage()
    const units = data.lessons.filter((l) => l.course === course),
      n = next(course),
      isES = course === 'es'
    const action = isES ? go('practice', 'Conversation practice') : go('map', 'Training map')
    return `${title(labels[course], isES ? 'Everyday Mexican Spanish for life in Playa del Carmen.' : 'Classroom theory, evidence and changed scenarios.', completed(course) + ' of ' + units.length + ' lessons complete', action)}
    ${n ? `<div class="resume ${course}">${icon('Bookmark')}<div><b>${html(n.title)}</b><small>${html(n.goal)}</small></div>${start(course, n)}</div>` : ''}
    ${isES ? '' : trainingPlan(data.academy.plan)}
    <div class="search">${icon('Search')}<input id="unitsearch" type="search" placeholder="Find a lesson or skill" aria-label="Search lessons"></div>
    <div id="units">
    ${list(
      [...new Set(units.map((l) => l.section))],
      (section) =>
        `<section class="unitgroup"><h2 class="group">${html(section)}</h2><div class="paper">${list(
          units.filter((l) => l.section === section),
          (l) => {
            const a = data.active.find((i) => i.mode === 'lesson' && i.unit === l.id)
            return `<button class="row" data-act="${a ? 'resume' : 'begin'}" data-val="${a ? a.id : l.id}" data-skill="${html(l.skill)}"><i class="badge ${course}">${l.completed ? icon('CircleCheck') : l.id.match(/\d+/)[0]}</i><span class="rowtitle"><b>${html(l.title)}</b><small>${html(l.goal)}</small></span><span class="duedate">${a ? 'Resume' : l.legacy ? 'Earlier' : l.completed ? 'Revisit' : l.minutes + ' min'}</span>${icon('ChevronRight', 17)}</button>`
          },
        )}</div></section>`,
    )}
    </div><p id="no-units" hidden>No lessons matched. Try a different term.</p>
    <p class="caption">${isES ? 'Play a phrase or practise aloud at your own pace. Studio does not grade pronunciation.' : 'Use this collection for classroom study only. Practical skills require supervised training.'}</p>`
  }
  function week() {
    const dates = Array.from({ length: 7 }, (_, i) =>
      new Date(Date.parse(data.date) + (i - 6) * 86400000).toISOString().slice(0, 10),
    )
    const totals = dates.map((day) => ({
      day,
      n: data.recent.filter((x) => x.finished.slice(0, 10) === day).length,
      minutes: Math.round(data.activity.reduce((m, a) => m + (a.day === day ? a.seconds : 0), 0) / 60),
    }))
    const max = Math.max(1, ...totals.map((x) => x.minutes))
    return `<div class="week" role="list" aria-label="Active study minutes by date">${list(totals, ({ day, n, minutes }) => `<div role="listitem" title="${date(day)} · ${n} finished" aria-label="${date(day)}, ${minutes} minutes, ${n} activities"><span>${minutes > 0 ? minutes + 'm' : n ? '&lt;1m' : '–'}</span><div><i style="height:${Math.max(n ? 10 : 0, (100 * minutes) / max)}%"></i></div><small>${date(day, { weekday: 'short' })}</small></div>`)}</div>`
  }
  function feedback() {
    const count = data.active.length
    return `<section class="panel weekly">${meta('Active minutes · Last 7 days')}${week()}<p>${weekly()}</p>
   ${count ? `<details><summary>${count} in progress</summary>${list(data.active, sessionRow)}</details>` : ''}
   ${data.pilot ? `<details><summary>Your first week</summary>${line('Started', date(data.pilot.start))}${line('Lessons finished', data.pilot.es + ' Spanish · ' + data.pilot.fire + ' fire')}${line('Fresh reviews', data.pilot.fresh ? data.pilot.met + ' of ' + data.pilot.fresh + ' met' : 'Pending')}${line('Technical issues', data.pilot.issues)}</details>` : ''}
   </section>`
  }
  function tutorPanel(r) {
    const es = r.course === 'es',
      enabled = desktop || (native && es && tutorReady)
    const ask =
      r.stage === 'reflect'
        ? 'Review my response against the criteria and suggest one change.'
        : es
          ? 'Play the other person in this scenario in Mexican Spanish. Start with one short line and wait.'
          : 'Ask one classroom question, then wait for my explanation.'
    const prompt = r.stage === 'reflect' ? 'Review my answer' : es ? 'Start a role-play' : 'Teach a recruit'
    const messages = list(r.messages || [], message)
    if (!enabled) {
      const hint =
        r.stage === 'predict'
          ? 'What do you already know about this situation? Say one thing you’ll need to find out.'
          : es
            ? 'Try the same exchange at a different time or place. Say it once without looking, then check the details.'
            : 'Explain one link in your reasoning to a new recruit. What would make you change your mind?'
      return `<aside class="tutor panel selfguide"><div class="between"><h3>${icon('Lightbulb', 21)} Talk it through</h3></div><p>${hint}</p>
      ${es && r.stage !== 'predict' ? `<div class="wrap">${button('speak', '¿Me repite, por favor?', 'Volume2', 'chip', '¿Me repite, por favor?')}${button('speak', 'Más despacio, por favor.', 'Volume2', 'chip', 'Más despacio, por favor.')}</div>` : ''}
      ${button('note', 'Save a question', 'NotebookPen', 'link', r.course)}
      ${messages ? `<details><summary>Earlier tutor conversation</summary>${messages}</details>` : ''}
      ${native && es ? '<small class="foot">On-device tutoring needs Apple Intelligence on a supported iPhone or iPad.</small>' : ''}</aside>`
    }
    return `<aside class="tutor panel"><div class="between"><h3>${icon('AudioLines', 21)} Tutor</h3><span class="minor" id="tstate">${desktop ? 'On demand' : 'On device'}</span></div>
    <div class="thread" id="thread" role="log" aria-label="Tutor conversation">
    <div class="prompt"><b>${es ? '¿Listo para practicar?' : 'Let’s talk it through.'}</b>
    <p>${es ? 'Try a short exchange or ask how to say something.' : 'Explain the case in your own words or ask for another classroom example.'}</p>
    ${button('suggest', prompt, 'MessageCircle', 'chip', ask)}</div>${messages}</div>
    <div class="chatbox"><textarea rows="2" maxlength="${desktop ? 4000 : 1000}" id="chat" aria-label="Message your tutor" placeholder="Ask your tutor…"></textarea>${bare('chat', 'SendHorizontal', 'Send message')}</div>
    ${desktop ? `<div id="callcontrols">${button('voice', 'Start voice', 'Mic', 'secondary wide')}</div>` : ''}
    <small class="foot">${desktop ? 'Uses your signed-in Codex allowance. OpenAI receives the lesson context, recent chat and any live microphone audio.' : 'Apple Intelligence answers on this device.'} Check replies against the lesson. You choose the rating.</small></aside>`
  }
  function review() {
    const cards = data.cards.filter((c) => reviewCourse === 'all' || c.course === reviewCourse)
    const listRows = (flag) => cards.filter((c) => c.ready === flag)
    return (
      title('Review', 'Try one to three checks. You can leave the rest for another day.', metaDate()) +
      `<div class="filters">${list(['all', ...courses], (k) => button('filter', k === 'all' ? 'All courses' : labels[k], symbols[k] || '', 'chip ' + (k === reviewCourse ? 'selected' : ''), k))}</div>
 ${data.academy.pending && reviewCourse !== 'es' ? `<p class="notice">Fire reviews are on hold for the baseline. ${go('fire', 'Open ' + data.academy.next)}</p>` : ''}
 <div class="between headrow" data-clock="heading"><h2>Ready now ${pill(listRows(true).length)}</h2>${listRows(true).length ? button('review', 'Start review', 'Play', 'primary', listRows(true)[0].unit) : ''}</div>
 <div class="paper" data-clock="ready">${list(listRows(true), row) || empty('No more reviews due today.')}</div>
 <h2 class="group">Coming up</h2><div class="paper" data-clock="upcoming">${list(listRows(false), row) || empty('Finish a lesson to plan your next review.')}</div>
 <p class="caption">Your comparison schedules the next check. A replay, help and a repeated example are recorded separately. Classroom self-review cannot validate practical skills.</p>`
    )
  }
  const metaDate = () => date(data.date, { weekday: 'long', month: 'long', day: 'numeric' })
  function journalHead() {
    return (
      title(
        'Progress',
        '',
        'Your study record',
        viewName === 'progress/notebook' ? '' : button('note', 'Add note', 'Plus', 'secondary'),
      ) + journalTabs(viewName)
    )
  }
  function progress() {
    if (viewName !== 'progress') return journalHead() + journal(data, viewName)
    const reviews = data.recent.filter((x) => x.mode === 'review'),
      clean = reviews.filter((x) => !x.seen && !x.hint && !x.primed)
    const met = clean.filter((x) => x.rating === 'met')
    const timed = Math.round(data.activity.reduce((sum, x) => sum + x.seconds, 0) / 60)
    const metric = (n, t) => `<div class="metric"><strong>${n}</strong><small>${t}</small></div>`
    return (
      journalHead() +
      `<div class="paper grid4">${metric(data.recent.filter((x) => x.mode === 'lesson').length, 'Studio lessons finished') + metric(reviews.length, 'Review attempts') + metric(clean.length ? met.length + ' / ' + clean.length : '—', 'Met on fresh reviews') + metric(timed, 'Active minutes · estimate')}</div>
 <p class="caption">Self-reported results. Fresh reviews exclude help, same-day teaching or related baseline feedback and repeated cases. An immediate lesson exit counts as practice. Remaining skills stay untested.</p>
 <h2 class="group">Your week</h2>${feedback()}
 <div class="two summaries">${list(courses, (k) => {
   const all = data.recent.filter((r) => r.course === k),
     mistake = unresolved(all).find((r) => r.rating !== 'met' || r.hint)
   const c = clean.filter((r) => r.course === k),
     l = next(k)
   return `<section class="panel">${label(k)}<h3>${k === 'es' ? 'Everyday communication' : 'Classroom reasoning'}</h3>
 ${line('Fresh checks', c.length ? c.filter((r) => r.rating === 'met').length + ' of ' + c.length + ' met' : 'Pending')}
 ${line('Supported', all.filter((r) => r.hint).length + ' checks')}
  ${k === 'es' ? listeningProgress(c) : ''}
 ${line('Next focus', k === 'fire' && data.academy.pending ? 'Baseline · ' + data.academy.next : html(mistake?.title || l?.title || 'Spaced review'))}

 <p>${k === 'es' ? 'Speaking and pronunciation need separate practice.' : 'Use these self-ratings for study. They do not establish practical readiness.'}</p>${go(k, 'Explore course')}</section>`
 })}</div>
 ${data.academy.pending ? baselineBanner(data.academy) : baselineResults(data.academy.report)}
 <div class="record-links">${go('progress/history', 'Attempt history')}${go('progress/notebook', 'Open notebook')}</div>`
    )
  }
  function listeningProgress(fresh) {
    const listens = fresh.filter((r) => r.plays > 0)
    const report = (plays) => {
      const sample = listens.filter((r) => r.plays === plays)
      return sample.length
        ? sample.filter((r) => r.rating === 'met').length + ' of ' + sample.length + ' met'
        : 'Pending'
    }
    return line('Listening · one play', report(1)) + line('Listening · two plays', report(2))
  }
  function unresolved(history) {
    const latest = new Map()
    for (const r of history) if (!latest.has(r.unit)) latest.set(r.unit, r)
    return history.filter((r) => latest.get(r.unit).rating !== 'met' || latest.get(r.unit).hint)
  }
  function weekly() {
    const week = data.recent.filter((r) => stamp(data.date) - stamp(r.finished) < 7 * 86400000)
    const struggling = unresolved(week).filter((r) => r.rating !== 'met' || r.hint)
    const high = struggling.find((r) => r.confidence === 'high')
    const repeated = struggling.find(
      (r) =>
        new Set(struggling.filter((x) => x.unit === r.unit).map((x) => x.finished.slice(0, 10))).size > 1,
    )
    if (repeated)
      return (
        'Try a different approach to ' +
        html(repeated.title) +
        '. ' +
        (repeated.course === 'es'
          ? 'Start with the meaning, then rebuild the key phrase from memory.'
          : 'Draw or describe the sequence, then explain it to a recruit.') +
        ' Check it again in a changed case on another day.'
      )
    if (high)
      return (
        'You felt confident about “' +
        html(high.title) +
        '” and found a gap. Explain what changed in your own words before the next review.'
      )
    if (struggling.length)
      return (
        'Return to “' +
        html(struggling[0].title) +
        '” when it comes due. Try explaining the missing detail before looking at the example.'
      )
    return week.length
      ? 'Keep the next review short. Check that you can use the same idea in a different context.'
      : 'Choose a short lesson or one review to get started. Your study days will appear here.'
  }
  function mapPage() {
    if (data.academy.pending) return academyPage()
    return (
      title(
        'Training map',
        'The earlier 72 subjects and 216 proposed objectives. Lesson links indicate related practice only.',
        'Bomberos',
        go('fire', 'Back to lessons'),
      ) +
      `<p class="notice">Original module numbers belong to the previous curriculum. Each target below is a planning reference. A full assessment needs a verified rubric. Local procedures and supervised skills require their own evidence.</p>
 <div class="search">${icon('Search')}<input id="mapsearch" placeholder="Find a subject or objective" aria-label="Search training map"></div>
 <div id="maplist">${list(
   data.roadmap,
   (
     m,
   ) => `<details class="mapitem"><summary><span class="small">${m.id}</span> ${html(m.subject)} <em>${data.lessons.some((l) => l.modules.includes(m.id)) ? 'Related practice' : 'Pending sources'}</em></summary>
 <p>Earlier prerequisites · ${m.requires.join(', ') || 'None listed'}</p>
 ${list(m.objectives, (o) => line(html(o.target), html(o.legacyStatus) + ' · legacy'))}
 <div class="wrap">${list(
   data.lessons.filter((l) => l.modules.includes(m.id)),
   (l) => button('begin', html(l.title), 'BookOpen', 'chip', l.id),
 )}</div></details>`,
 )}</div>`
    )
  }
  function sourceCard(s) {
    const heading = viewName === 'library' ? 'h2' : 'h3'
    return `<article class="source"><div>${meta(html(s.id) + ' · ' + html(s.checked))}<${heading}>${source(s)}</${heading}></div><p>${html(s.scope)}</p><small>${html(s.locator)}</small></article>`
  }
  function filterSources() {
    let text = fold(bookFilter)
    const src = data.sources.filter(
      (x) =>
        (bookCategory === 'All' ||
          (x.id.startsWith('ES') ? 'Spanish' : x.id.startsWith('F') ? 'Fire' : 'Learning') ===
            bookCategory) &&
        fold(Object.values(x).join(' ')).includes(text),
    )
    return list(src, sourceCard) || empty('No references match this search.')
  }
  function library() {
    return (
      title(
        'Library',
        'Source passages, editions and limits for the current course.',
        data.sources.length + ' references',
        data.academy.pending ? go('fire', 'Fire baseline') : go('map', 'Training map'),
      ) +
      `<div class="search">${icon('Search')}<input id="booksearch" aria-label="Search library" placeholder="Search references, topics or publishers" value="${html(bookFilter)}"></div>
 <div class="filters">${list(data.academy.pending ? ['All', 'Spanish', 'Learning'] : ['All', 'Spanish', 'Fire', 'Learning'], (x) => button('category', x, '', 'chip ' + (x === bookCategory ? 'selected' : ''), x))}</div>
 <div class="sources" id="sourcecards">${filterSources()}</div>`
    )
  }
  function refs(r) {
    return r.refs?.length
      ? `<details><summary>${icon('BookOpen', 16)} Sources and scope (${r.refs.length})</summary>${list(r.refs, sourceCard)}</details>`
      : ''
  }
  function visual(v) {
    if (!v) return ''
    if (v.type === 'sequence')
      return `<div class="sequence">${list(v.steps, (s, i) => (i ? icon('ArrowRight') : '') + '<div>' + html(s) + '</div>')}</div>`
    if (v.type === 'table')
      return `<div class="tablewrap"><table><thead><tr>${list(v.headers, (t) => '<th>' + html(t) + '</th>')}</tr></thead><tbody>${list(v.rows, (a) => '<tr>' + list(a, (x) => '<td>' + html(x) + '</td>') + '</tr>')}</tbody></table></div>`
    if (v.type === 'bars')
      return `<div class="bars">${list(v.labels, (l, i) => `<div><span>${html(l)}</span><mark style="width:${Math.max(0, (100 * v.values[i]) / Math.max(1, ...v.values))}%"></mark><b>${html(v.values[i])} ${html(v.unit)}</b></div>`)}</div>`
    return ''
  }
  function editor(prompt) {
    return `<label class="area"><textarea autocorrect="off" autocapitalize="sentences" spellcheck="false" id="answer" aria-label="${html(prompt)}" rows="4" maxlength="4000" placeholder="${html(prompt)}">${html(run.draft)}</textarea></label><div id="draftstatus" class="minor">${run.draft ? 'Draft saved' : 'Saves as you type'}</div>`
  }
  const quote = (s) => (s ? `<div class="quote">${txt(s)}</div>` : '')
  const audioBtn = () =>
    button(
      'listen',
      'Play message',
      'Volume2',
      'secondary',
      '',
      run.stage === 'check' && run.record.plays >= 2 ? 'disabled' : '',
    )
  const nextBtn = (s) => button('advance', s + icon('ArrowRight', 17), '', 'primary')
  function contentPane(r) {
    const q = r.record,
      es = r.course === 'es'
    switch (r.stage) {
      case 'predict':
        return `${r.focus?.length ? `<div class="notice"><b>${html(r.focus[0].task)}</b><p>From ${html(r.focus[0].sample)} · ${html(r.focus[0].selfComparison)}. Start with what you remember from training.</p></div>` : ''}${meta('Make a prediction')}<h2>${html(r.scene)}</h2><p>Give it a try before opening the example. You can also think it through aloud.</p>
 ${editor('Your first thought (optional)')}${nextBtn('Explore the idea')}`
      case 'learn':
        return `${meta('Key idea')}<h2>${html(r.goal)}</h2><p class="prose">${txt(r.teach)}</p>${r.connection ? `<div class="notice"><b>${html(r.jurisdiction)}</b><p>${txt(r.connection)}</p></div>` : ''}${visual(r.visual)}
 <div class="example">${meta('Worked example')}<p>${txt(r.example)}</p>${es ? button('speak', 'Listen', 'Volume2', 'link', r.example) : ''}</div>
 ${q.predict ? `<details><summary>Your prediction</summary>${quote(q.predict)}</details>` : ''}
 ${r.chunks?.length ? `<div class="build"><h3>Build the phrase</h3><p>Tap the pieces in order.</p><div id="builder"></div></div>` : ''}
 ${labBox(r.unit)}${refs(r)}${nextBtn('Try it yourself')}`
      case 'practice':
        return `${meta(es ? 'Listening practice' : 'Changed case')}<h2>${html(r.exercise)}</h2>
 ${r.listen ? `<div class="listenbar">${audioBtn()}${button('transcript', 'Show text', 'Eye', 'link')}</div><div id="transcript" hidden>${quote(r.listen)}</div>` : ''}
 ${editor(es ? 'Your reply in Spanish…' : 'What do you think and why?')}${nextBtn('Compare reasoning')}`
      case 'debrief':
        return `${meta('Review your reasoning')}<h2>${html(r.exercise)}</h2>${quote(q.practice)}
 <div class="example"><p>${txt(r.debrief)}</p></div>
 <p>${es ? 'Try your own version once without the example.' : 'Explain this to a recruit. Give a different example and ask what would change.'}</p>
 ${refs(r)}${nextBtn('Start recall check')}<small class="foot">The tutor pauses during the check. Your answer is saved before you see feedback.</small>`
      case 'check':
        return `<div class="between">${meta(r.audio ? 'Listening check' : r.mode === 'review' ? 'Spaced review' : 'Lesson exit')}${q.seen ? pill('Repeat example') : pill('Independent try')}</div>
 <h2>${html(r.prompt)}</h2>${r.audio ? `<div class="listenbar">${audioBtn()}<span class="minor" id="playcount">${q.plays} of 2 plays</span>${button('audioIssue', 'Audio problem?', '', 'link')}</div>` : ''}
 ${editor('Write your answer before seeing any hints…')}
 <fieldset><legend>How confident do you feel?</legend><div class="wrap">${list(['low', 'medium', 'high', 'unsure'], (k) => `<label class="radio"><input type="radio" name="confidence" value="${k}"><span>${k === 'unsure' ? 'Unsure' : k[0].toUpperCase() + k.slice(1)}</span></label>`)}</div></fieldset>
 <label class="check"><input type="checkbox" id="help"> I used a clue or checked my notes</label>
 <div class="wrap">${nextBtn('Check my answer')}${button('pass', 'I don’t recall', '', 'plain')}</div>`
      case 'reflect':
      case 'done':
        return `${meta(r.finished ? 'Saved comparison' : 'Compare your answer')}<h2>${html(r.caseData.prompt)}</h2>
 ${r.caseData.audio ? quote(r.caseData.audio) : ''}${quote(q.answer)}
 <div class="minor">${html(q.confidence)} confidence ${q.hint ? '· Help used' : ''} ${q.plays ? '· ' + q.plays + ' plays' : ''}</div>
 <div class="example">${meta('One possible answer')}<p>${txt(r.caseData.model)}</p>${es && !r.caseData.audio && r.skill !== 'Reading' ? button('speak', 'Listen', 'Volume2', 'link', r.caseData.model) : ''}</div>
 <ul class="criteria">${list(r.caseData.criteria, (t) => `<li>${icon('Check', 16)}<span>${html(t)}</span></li>`)}</ul>
 ${refs(r)}${
   r.finished
     ? `<div class="notice"><b>${score[q.rating]} · Scheduled for ${date(q.next)}</b><p>${html(q.note)}</p></div>${r.mode === 'lesson' ? `<p>${html(r.field)}</p>${es ? '<p>Your listening check has its own place in Review.</p>' : ''}` : ''}<div class="wrap">${button('go', 'Back to today', 'House', 'primary', 'today')}${due().length ? button('quick', 'Next review', 'ArrowRight', 'secondary') : go('review', 'Review schedule')}</div>`
     : `<h3>How did you do?</h3>
 <p>Use the criteria above. Equivalent answers count. Only your self-review schedules the next check.</p>
 <textarea id="answer" maxlength="4000" rows="2" placeholder="Optional takeaway…" aria-label="Takeaway">${html(r.draft)}</textarea><div id="draftstatus" class="minor">${r.draft ? 'Draft saved' : 'Saves as you type'}</div>
 ${q.hint ? '' : `<label class="check"><input type="checkbox" id="help"> I had help before submitting</label>`}
 <div class="wrap">${q.passed ? button('rate', 'Review again tomorrow', 'RotateCcw', 'primary', 'again') : button('rate', 'Revisit', '', 'secondary', 'again') + button('rate', 'Partial', '', 'secondary', 'partial') + button('rate', 'Met criteria', 'Check', 'primary', 'met')}</div>`
 }`
    }
  }

  function message(m) {
    return `<div class="message ${m.role}"><small>${m.role === 'user' ? 'You' : 'Tutor'}${m.medium === 'voice' ? ' · Voice' : ''}</small><div>${txt(m.text)}</div></div>`
  }
  function lesson(r) {
    if (r.mode === 'baseline') return baselineLesson(r)
    const checks = r.mode === 'review' ? ['check', 'reflect'] : Object.keys(stages)
    const pos = checks.indexOf(r.stage)
    return `<div class="studyhead"><div class="between">${button('pause', r.finished ? 'Back' : 'Pause & save', r.finished ? 'ArrowLeft' : 'CirclePause', 'link')}${label(r.course)}</div>
 <h1>${html(r.title)}</h1>${r.finished ? '' : `<div class="steptext">${pos + 1} of ${checks.length} · ${stages[r.stage]}</div><div class="steps">${list(checks, (k, i) => `<span class="${i === pos ? 'current' : i < pos ? 'past' : ''}">${i < pos ? icon('Check', 13) : i + 1} ${stages[k]}</span>`)}</div>`}</div>
 <div class="studygrid ${r.stage === 'check' || r.finished ? 'solo' : ''}">
 <section class="lesson paper">${contentPane(r)}</section>
 ${r.stage === 'check' ? `<div class="muted protected">${icon('LockKeyhole', 16)} Tutor paused · Submit first, then compare.</div>` : r.finished ? '' : tutorPanel(r)}</div>`
  }
  const academyAction = (a, style = 'primary') =>
    button(
      a.id ? 'resume' : 'begin',
      (a.id ? 'Resume ' : 'Start ') + html(a.next) + icon('ArrowRight', 17),
      '',
      style,
      a.id || 'academy',
    )
  const academyBlock = (a) => a.blocks.find((b) => b.id === a.block)
  const bar = (n, d) =>
    `<progress class="firebar" max="${d}" value="${n}" aria-label="${n} of ${d}"></progress>`
  function baselineBanner(a) {
    return `<section class="baselineBanner"><div>${meta('Ontario · 2018 training')}
 <h2>${html(a.next)} · ${a.stage === 'compare' ? 'Compare your answer' : html(academyBlock(a).title)}</h2>
 <p>One question at a time, in English. Stop whenever you like. The app saves your place and holds related feedback until you finish the set.</p></div>
 <div>${academyAction(a)}<small>${a.compared} of ${a.total} comparisons saved</small></div></section>`
  }
  function academyPage() {
    const a = data.academy
    return (
      title(
        'Bomberos',
        'Find out what you can still explain from memory before revisiting the material.',
        'Fire Academy · Baseline',
      ) +
      baselineBanner(a) +
      `<div class="two summaries"><section class="panel">

 ${meta('At a glance')}<h3>${a.legacy ? 'Your earlier record' : 'About this assessment'}</h3>
 ${a.legacy ? line('Earlier answers', a.legacy) : ''}
 ${line('Submitted', a.submitted + ' of ' + a.total)}
 ${line('Comparisons', a.compared + ' of ' + a.total)}
 ${line('Unscored', a.deferred)}
 <p>Questions cover Ontario training and later evidence. Mark anything unfamiliar or unclear. Each answer is saved before feedback.</p></section>
 <section class="panel">${meta('After the baseline')}<h3>Your individual study plan</h3>
 <p>Rebuild weak areas, compare evidence since 2018, go further in fire science and learn how the same topics appear in Mexico.</p>
 <p>All 80 fire lessons and their reviews wait here. Spanish stays available.</p></section></div>
 <h2 class="group">Assessment sequence</h2><div class="paper">` +
      a.blocks
        .map((b, i) => {
          const offset = a.blocks.slice(0, i).reduce((sum, x) => sum + x.size, 0)
          const n = Math.min(b.size, Math.max(0, a.compared - offset))
          return `<div class="row blockrow ${b.id === a.block ? 'now' : ''}"><i class="badge fire">${b.id}</i>
   <span class="rowtitle"><strong>${html(b.title)}</strong><small>${n === b.size ? 'Reviewed' : b.id === a.block ? 'In focus' : 'Up next'}</small></span>
   <span class="blockbar">${bar(n, b.size)}</span><span class="duedate">${n} / ${b.size}</span></div>`
        })
        .join('') +
      `</div><p class="caption">These are narrow classroom samples. A correct response says nothing about current operational authorization.</p>`
    )
  }
  function baselineHead(a) {
    const b = academyBlock(a)
    return `<div class="studyhead"><div class="between">${button('pause', 'Pause & save', 'Bookmark', 'link')}${label('fire')}</div>
 <div class="between"><h1>Fire baseline</h1><span class="minor">${a.next} · ${a.position} of ${b.size}</span></div>
 ${bar(a.position - 1, b.size)}</div>`
  }
  function selectField(id, label, choices) {
    return `<label class="acselect">${label}<select id="${id}">${list(choices, ([val, name]) => `<option value="${val}">${html(name)}</option>`)}</select></label>`
  }
  function baselineProbe(r) {
    const a = r.academy
    return `<div class="academyBody"><div class="between">${meta('Recall · ' + a.next)}${pill('Individual firefighter · English')}</div>
 <h2>${html(r.prompt)}</h2>
 <p class="minor">Give your reasoning in your own words. Include what you remember being taught, even if you think it has changed.</p>
 ${editor('Your answer from memory')}
 <fieldset><legend>How confident are you?</legend><div class="wrap">${list(['low', 'medium', 'high', 'unsure'], (v) => `<label class="radio"><input type="radio" name="confidence" value="${v}"><span>${v[0].toUpperCase() + v.slice(1)}</span></label>`)}</div></fieldset>
 <div class="acfields">${selectField('memory', 'When did you learn this?', memValues)}${selectField('exposure', 'Recent exposure in this refresher', exposureValues)}</div>
 <small>Both answers help separate your 2018 recall from recent practice. Choose Unsure if you can’t tell.</small>
 <label class="check"><input type="checkbox" id="help"> I used a clue or looked something up</label>
 <div class="wrap">${button('baseline', 'Save answer' + icon('ArrowRight', 17), '', 'primary', 'answer')}
 ${button('baseline', 'I don’t recall', '', 'plain', 'miss')}</div>
 <div class="wrap acminor">${r.variant === 'C' ? button('baseline', 'I’ve seen this question', '', 'link', 'alternate') : trail('Alternate question · prior exposure recorded')}
 ${button('deferDialog', 'Question unclear?', '', 'link')}</div></div>`
  }
  function authorityList(r) {
    return `<div class="acrefs">${list(
      r.refs,
      (t) => `<div><b>${html(t.code)} ${html(t.revision)}</b> · ${source(t)}
 <small>${html(t.locator)} · Checked ${html(t.checked)}</small><small>${html(t.scope)}</small></div>`,
    )}</div>`
  }
  function baselineCompare(r) {
    const a = r.response
    return `<div class="academyBody">${meta('Compare · ' + a.id)}<h2>${html(r.prompt)}</h2>
 ${quote(a.text)}<small>${html(a.confidence)} confidence · ${a.exposure === 'fresh' ? 'No recent exposure reported' : 'Prior or uncertain exposure'}${a.help ? ' · Help used' : ''}</small>
 ${r.later ? `<div class="notice">This check uses the ${html(r.later)}. It informs your refresher and stays out of your 2018 recall results.</div>` : ''}
 ${authorityList(r)}
 <div class="example">${meta('What to look for')}<p>${txt(r.minimum)}</p></div>
 ${
   a.deferred
     ? '<p>Held without a score. Revisit the source with an instructor before drawing a conclusion.</p>' +
       quote(a.deferral)
     : a.missed
       ? '<p>Recorded as a recall gap. Your training history determines how to revisit it.</p>'
       : selectField('comparison', 'How does your first answer compare?', comparisons)
 }
 <small>${a.help ? 'Assisted work is recorded separately.' : 'Equivalent wording counts. A later check will test transfer.'}</small>
 <label class="check"><input type="checkbox" id="changed"> I remember being taught something different. Check the dates during training.</label>
 ${editor('Optional note about the difference or what you want to practise')}
 <div class="wrap">${button('baseline', 'Save comparison' + icon('ArrowRight', 17), '', 'primary', 'compare')}
 ${button('pause', 'Pause here', '', 'plain')}</div></div>`
  }
  function baselineLesson(r) {
    if (r.finished)
      return (
        title(
          'Your starting point',
          'Your first answers are saved. Start with a priority or choose a different area.',
          'Fire Academy · Baseline complete',
        ) +
        suggestedOrder(data.academy.plan) +
        baselineResults(r.report, true) +
        trainingPlan(data.academy.plan) +
        go('fire', 'All fire lessons')
      )
    return `<div class="acroom">${baselineHead(r.academy)}<div class="paper lesson">
 ${r.stage === 'probe' ? baselineProbe(r) : baselineCompare(r)}</div>
 <p class="protected muted">${icon('LockKeyhole', 16)} Tutor paused · Personal theory assessment only</p></div>`
  }
  function suggestedOrder(plan) {
    return plan?.ahead.length
      ? `<h2 class="group">Suggested order</h2><div class="paper">
 ${list(
   plan.ahead,
   (x, i) => `<button class="row" data-act="begin" data-val="${html(x.unit)}">
 <i class="badge fire">${i + 1}</i><span class="rowtitle"><strong>${html(x.title)}</strong>
 <small>${html(x.track)} · ${html(x.reason)}${x.evidence ? ' · ' + html(x.evidence) : ''}</small></span>${icon('ChevronRight', 17)}</button>`,
 )}
 </div><p class="caption">Your next steps adjust as you finish lessons and try reviews.</p>`
      : ''
  }
  function trainingPlan(plan) {
    if (!plan) return ''
    return `<div class="trackgrid">${list(plan.lanes, (t) => {
      const l = t.items[0]
      return `<section class="panel"><div class="between">${meta(t.title)}${pill(t.items.length + ' left')}</div>
  ${
    l
      ? `<h3>${html(l.title)}</h3><p>${html(l.reason)}${l.evidence ? ' · ' + html(l.evidence) : ''}</p>
  ${button('begin', 'Open lesson' + icon('ArrowRight', 16), '', 'link', l.unit)}`
      : empty('No new lessons here.')
  }</section>`
    })}</div>`
  }
  function baselineResults(report, full = false) {
    if (!report) return ''
    const o = report.ontario
    return `<h2 class="group">What came back from 2018?</h2>
 <div class="panel">
 <p>${o.eligible ? `Of ${o.eligible} unaided questions you associated with your Ontario training and hadn’t reviewed recently, you marked ${o.recalled} correct, ${o.partial} partial and ${o.missed} missed.` : 'No clearly independent sample from your 2018 training yet.'} ${o.other ? o.other + ' other responses you linked to 2018 were set aside because of prior exposure, help, uncertainty or a newer edition.' : ''}</p>
 <div class="acmetrics">
 ${line('Compared with a score', report.compared + ' / 71')}
 ${line('Reported 2018 training', report.trained)}${line('Independent across all dates', report.independent)}
 ${line('Priority explanations', report.urgent)}${line('Check for changes', report.changed)}
 </div><p>Self-comparisons. Questions tied to later editions stay outside the 2018 results. Each flagged change needs verification.</p>
 ${
   full
     ? `<details><summary>Topics to revisit by priority</summary>
 ${list(
   [
     ['Check your explanation', (x) => x.rank === 0],
     ['Possible changes since training', (x) => x.changed],
     ['Open questions', (x) => x.score === null],
     [
       'Strong independent recall from 2018',
       (x) => x.memory === '2018' && x.independent && !x.later && x.score >= 3,
     ],
   ],
   ([name, pick]) => {
     const entries = report.records.filter(pick)
     return `<h3>${name}</h3>${entries.length ? list(entries, (x) => button('begin', html(x.id + ' · ' + (byId(x.unit)?.title || x.unit)), 'BookOpen', 'link', x.unit)) : '<small>No samples in this group.</small>'}`
   },
 )}</details>`
     : ''
 }
 ${
   full
     ? `<details><summary>Review answers and reasons</summary>
 ${list(
   report.records,
   (
     x,
   ) => `<details><summary>${x.id} · ${html(x.category)} · ${x.score === null ? 'Unscored' : x.score + ' / 5'}${x.changed ? ' · Check for changes' : ''}</summary>
 <small>${html(memValues.find(([v]) => v === x.memory)?.[1])} · ${html(exposureValues.find(([v]) => v === x.exposure)?.[1])}${x.assisted ? ' · Help used' : ''}${x.later ? ' · ' + html(x.later) : ''}</small>
 <p>${html(x.prompt)}</p>${quote(x.answer)}${x.deferral ? '<p>Deferred · ' + html(x.deferral) + '</p>' : ''}${authorityList(x)}
 <p>${html(x.minimum)}</p>${x.note ? quote(x.note) : ''}
 <small>${html(x.confidence)} confidence · ${html(x.task)}</small>
 ${button('begin', 'Related lesson · ' + html(x.unit), 'BookOpen', 'link', x.unit)}</details>`,
 )}
 </details><small>0 missed · 1 assisted recognition · 2 partial · 3 correct · 4 explained. Level 5 requires a separate transfer task.</small>`
     : button('resume', 'Review the baseline record', 'BookOpen', 'link', data.academy.id)
 }
 </div>`
  }

  function page() {
    if (run) return lesson(run)
    if (section === 'progress') return progress()
    if (section === 'practice') return practice.render(viewName)
    const routes = {
      today: home,
      courses: coursesPage,
      es: () => curriculum('es'),
      fire: () => curriculum('fire'),
      review,
      progress,
      library,
      map: mapPage,
    }
    return (Object.hasOwn(routes, viewName) ? routes[viewName] : home)()
  }
  function refreshClock(newDay) {
    const greeting = $('.home .pagehead h1')
    if (greeting) {
      const text = intro(store.name)
      if (greeting.innerHTML !== text) greeting.innerHTML = text
    }
    if (!newDay) return

    const count = due().length
    for (const item of $$('.navitem[data-val="review"]')) {
      const badge = item.querySelector('small')
      if (count) {
        const label = badge || item.appendChild(document.createElement('small'))
        label.textContent = count
      } else badge?.remove()
    }
    if (viewName === 'progress') {
      $('.weekly .week').outerHTML = week()
      $('.weekly > p').innerHTML = weekly()
    }
    if (viewName !== 'today' && viewName !== 'review') return
    $('#page .pagehead .eyebrow').textContent = metaDate()
    // Only refresh the time-sensitive groups. Keep the focused button in
    // the document even when another review joins the list ahead of it.
    const fresh = document.createElement('template')
    fresh.innerHTML = page()
    for (const group of $$('#page [data-clock]')) {
      const next = fresh.content.querySelector(`[data-clock="${group.dataset.clock}"]`)
      if (!next || group.isEqualNode(next)) continue
      const active = document.activeElement
      if (!group.contains(active)) {
        group.replaceChildren(...next.childNodes)
        continue
      }
      const match = [...next.children].find(
        (el) => el.dataset.act === active.dataset.act && el.dataset.val === active.dataset.val,
      )
      if (match && active.parentElement === group) {
        for (const node of [...group.childNodes]) if (node !== active) node.remove()
        while (match.previousSibling) group.prepend(match.previousSibling)
        while (match.nextSibling) group.append(match.nextSibling)
        active.replaceChildren(...match.childNodes)
      } else {
        // A disappearing action can safely retire once the user leaves it.
        const badge = next.querySelector('.pill')
        if (badge) group.querySelector('.pill').textContent = badge.textContent
        const day = data.date
        function retire(event) {
          if (group.contains(event.relatedTarget)) return
          group.removeEventListener('focusout', retire)
          if (group.isConnected && day === data.date) group.replaceChildren(...next.childNodes)
        }
        group.addEventListener('focusout', retire)
      }
    }
  }
  return { page, nav, topbar, tabs, filterSources, section, refreshClock }
}
