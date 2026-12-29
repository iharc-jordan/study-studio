import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createPractice} from '../web/practice.mjs'

const {scenes} = JSON.parse(readFileSync(new URL('../web/data/catalog.json', import.meta.url),'utf8'))
const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')

// Exercise the view contract with an isolated event target, including delayed speech.
// Controls are reconstructed on each redraw, just like replacing root.innerHTML.
function harness({bank = scenes, speak = async () => {}} = {}) {
  const calls = [], notices = [], routes = [], focused = [], controls = new Map(), listeners = new Set()
  let html = '', stopped = 0
  const view = createPractice({
    scenes:bank, escape, icon:name => `<svg aria-hidden="true">${name}</svg>`,
    speak:(text,rate) => { calls.push([text,rate]); return speak(text,rate) },
    stop:() => stopped++, toast:value => notices.push(value), go:route => routes.push(route)
  })
  const root = {
    matches: selector => selector === '[data-practice-root]',
    contains: button => controls.get(button.dataset.practice) === button,
    addEventListener(type,listener) { assert.equal(type,'click'); listeners.add(listener) },
    removeEventListener(type,listener) { assert.equal(type,'click'); listeners.delete(listener) },
    querySelector(selector) {
      const key = selector.slice(1,-1)
      return html.includes(key) ? {focus() { focused.push(key) }} : null
    },
    set innerHTML(text) {
      html = text
      controls.clear()
      for (const match of text.matchAll(/<button[^>]*data-practice="([^"]+)"([^>]*)>([\s\S]*?)<\/button>/g)) {
        const [,key,attrs,content] = match
        assert.equal(controls.has(key),false,`Duplicate control ${key}`)
        const properties = new Map([['aria-label',/aria-label="([^"]+)"/.exec(attrs)?.[1]]])
        const button = {
          dataset:{practice:key}, disabled:attrs.includes('disabled'), innerHTML:content,
          getAttribute:name=>properties.get(name), setAttribute:(name,value)=>properties.set(name,value),
          removeAttribute:name=>properties.delete(name), closest:selector=>selector==='[data-practice]'?button:null
        }
        controls.set(key,button)
      }
    }
  }
  function open(route) {
    view.unmount()
    root.innerHTML = view.render(route)
    view.mount({matches:()=>false,querySelector:()=>root},route)
  }
  function press(key) {
    assert.equal(listeners.size,1)
    assert.ok(controls.get(key), `Button unavailable: ${key}`)
    return [...listeners][0]({target:controls.get(key)})
  }
  open('practice')
  return {view, root, press, open, calls, notices, routes, focused, controls, listeners,
    get html() { return html }, get stopped() { return stopped }}
}

test('all ten scenes have an end-to-end route and no mutation of course or review data', async () => {
  assert.equal(scenes.length,10)
  const before = JSON.stringify(scenes)
  const h = harness()
  assert.equal((h.html.match(/data-practice="open-/g) || []).length, 10)
  assert.doesNotMatch(h.html,/data-act=/)
  for (const [index,scene] of scenes.entries()) {
    h.press('open-'+index)
    assert.equal(h.routes.at(-1),'practice/'+index)
    h.open(h.routes.at(-1))
    for (const [i,line] of scene.turns.entries()) {
      assert.ok(h.html.includes(`Turn ${i+1} of ${scene.turns.length}`))
      assert.ok(h.html.includes(escape(line.say)))
      assert.ok(!h.html.includes(escape(line.meaning)))
      h.press('meaning')
      assert.ok(h.html.includes(escape(line.meaning)))
      h.press('meaning')
      await h.press('play-prompt')
      assert.deepEqual(h.calls.at(-1),[line.say,1])
      const j = line.options.findLastIndex(item=>item.ok)
      const chosen = line.options[j]
      h.press('pick-'+j)
      assert.ok(h.html.includes(escape(chosen.response)))
      assert.ok(h.html.includes(escape(chosen.note)))
      await h.press('play-mine')
      assert.deepEqual(h.calls.at(-1),[chosen.reply,1])
      await h.press('play-response')
      assert.deepEqual(h.calls.at(-1),[chosen.response,1])
      assert.match(h.html,i===scene.turns.length-1?/Finish scene/:/Next turn/)
      h.press('advance')
    }
    assert.match(h.html, /Scene complete/)
    assert.match(h.html, /3 of 3 replies worked on your first try/)
    assert.equal(h.focused.at(-1),'data-practice-anchor="summary"')
    assert.match(h.html,/review schedule stays the same/)
    await h.press('play-log-0-say')
    assert.deepEqual(h.calls.at(-1),[scene.turns[0].say,1])
    if (index < scenes.length-1) {
      assert.ok(h.controls.has('open-'+(index+1)))
    } else assert.match(h.html,/Back to Today/)
    h.press('practice')
    h.open(h.routes.at(-1))
    assert.equal((h.html.match(/View recap/g) || []).length, index+1)
  }
  assert.deepEqual(h.notices,[])
  assert.equal(JSON.stringify(scenes),before)
})

test('a wrong option can be repaired, never counted as a first try, even after leaving and returning', () => {
  const h = harness()
  for (const [index,scene] of scenes.entries()) {
    const route = 'practice/'+index
    h.open(route)
    for (const [i,line] of scene.turns.entries()) {
      for (const [j,option] of line.options.entries()) {
        if (option.ok) continue
        h.press('pick-'+j)
        assert.match(h.html,/Try another reply/)
        assert.ok(h.html.includes(escape(option.note)))
        assert.ok(h.html.includes(escape(option.response)))
        h.open('practice')
        assert.ok(h.html.includes('Resume turn '+(i+1)))
        h.open(route)
        assert.match(h.html,/Try another reply/)
        h.press('advance')
        assert.equal(h.controls.get('pick-'+j).disabled,true)
        h.press('pick-'+j)
        assert.ok(h.html.includes('What would you say?'))
      }
      h.press('pick-'+line.options.findIndex(option=>option.ok))
      h.press('advance')
    }
    assert.match(h.html,/You changed your reply on all 3 turns/)
    assert.match(h.html,/You first chose/)
    h.open(route)
    assert.match(h.html,/Scene complete/)
    h.press('replay')
    assert.match(h.html,/Turn 1 of 3/)
    assert.doesNotMatch(h.html,/Earlier turns|Tried|Scene complete/)
  }
})

test('listening first keeps both transcript and response options hidden until heard or explicitly revealed', async () => {
  const h = harness()
  h.press('mode')
  assert.match(h.html,/aria-checked="true"/)
  h.open('practice/0')
  const [one,two] = scenes[0].turns
  assert.ok(!h.html.includes(escape(one.say)))
  assert.ok(!h.html.includes(escape(one.meaning)))
  assert.ok(!h.controls.has('pick-0'))
  await h.press('play-slow')
  assert.deepEqual(h.calls,[[one.say,.8]])
  assert.equal(h.focused.at(-1),'data-practice-anchor="options"')
  assert.ok(!h.html.includes(escape(one.say)))
  assert.ok(h.controls.has('pick-0'))
  h.press('text')
  assert.ok(h.html.includes(escape(one.say)))
  h.press('meaning')
  assert.ok(h.html.includes(escape(one.meaning)))
  h.press('text')
  assert.ok(!h.html.includes(escape(one.meaning)))
  h.press('pick-'+one.options.findIndex(x=>x.ok))
  h.press('advance')
  assert.ok(!h.html.includes(escape(two.say)))
  assert.ok(!h.controls.has('pick-0'))
  h.press('text')
  assert.ok(h.html.includes(escape(two.say)))
  assert.ok(h.controls.has('pick-0'))
  h.open('practice/1')
  assert.ok(!h.controls.has('pick-0'))
})

test('audio failure provides a reading fallback and does not leak system errors', async () => {
  const h = harness({speak:()=>{throw Error('private detail')}})
  h.open('practice/0')
  h.press('mode')
  await h.press('play-prompt')
  assert.ok(h.html.includes(escape(scenes[0].turns[0].say)))
  assert.ok(h.controls.has('pick-0'))
  assert.equal(h.notices.length,1)
  assert.match(h.notices[0],/reading/)
  assert.doesNotMatch(h.notices[0],/private detail/)
})

test('interrupting speech, starting a different line and leaving invalidate all pending audio', async () => {
  const pending = []
  const h = harness({speak:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))})
  h.open('practice/0')
  h.press('mode')
  const first = h.press('play-slow')
  assert.equal(h.controls.get('play-slow').getAttribute('aria-label'),'Stop playback')
  const second = h.press('play-prompt')
  assert.equal(h.stopped,1)
  pending[0].resolve()
  await first
  assert.ok(!h.controls.has('pick-0'))
  await h.press('play-prompt')
  assert.equal(h.stopped,2)
  assert.equal(h.controls.get('play-prompt').getAttribute('aria-label'),'Listen to the line')
  pending[1].reject(Error('interrupted'))
  await second
  const third = h.press('play-slow')
  h.open('practice/1')
  assert.equal(h.stopped,3)
  const unchanged = h.html
  pending[2].resolve()
  await third
  assert.equal(h.html,unchanged)
  assert.deepEqual(h.notices,[])
  h.view.unmount()
  h.view.unmount()
  assert.equal(h.listeners.size,0)
})

test('cancelled playback does not give listening credit or unlock hidden replies', async () => {
  const h = harness({speak:async()=>({cancelled:true})})
  h.open('practice/0')
  h.press('mode')
  await h.press('play-prompt')
  assert.ok(!h.controls.has('pick-0'))
  assert.deepEqual(h.notices,[])
})

test('invalid routes show the chooser and catalog text is escaped in every stage', () => {
  const unsafe = '<img src=bad onerror="unsafe()">'
  const line = {say:unsafe, meaning:unsafe,options:[{reply:unsafe,note:unsafe,response:unsafe,ok:true}]}
  const h = harness({bank:[{title:unsafe, setting:unsafe, lesson:'ES99', turns:[line]}]})
  for (const route of ['practice','practice/-1','practice/00','practice/0/1','practice/99','practice/0']) {
    h.open(route)
    assert.ok(h.html.includes(escape(unsafe)))
    assert.doesNotMatch(h.html,/<img/)
    assert.equal(h.controls.has('pick-0'),route==='practice/0')
  }
  for (const key of ['meaning','pick-0','advance']) {
    h.press(key)
    assert.doesNotMatch(h.html,/<img/)
  }
})
