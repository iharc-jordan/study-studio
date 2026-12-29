const bridge = globalThis.webkit?.messageHandlers?.studio
export const native = !!bridge && location.protocol === 'studio:'
const desktopToken = globalThis.document?.querySelector('meta[name=studio-desktop]')?.content
export const desktop = !!desktopToken && location.hostname === '127.0.0.1'
export const device = native ? 'iOS app' : desktop ? 'Desktop app' : 'Web app'

export async function system(action, args = {}) {
  if (!native) throw new Error('Open the installed iOS app to use this feature.')
  const reply = await bridge.postMessage({ ...args, action })
  if (reply.error)
    throw Object.assign(new Error(reply.message || 'This action is unavailable.'), { code: reply.error })
  return reply
}
export function pulse(kind = 'selection') {
  if (native) system('haptic', { kind }).catch(() => {})
}
export async function local(action, args = {}, keepalive = false) {
  if (!desktop) throw new Error('This feature needs the Study Studio desktop app.')
  let reply
  try {
    const res = await fetch('/desktop/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio': desktopToken },
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      body: JSON.stringify(args),
      keepalive,
    })
    reply = await res.json()
  } catch {
    throw new Error('Reopen Study Studio from the desktop shortcut to reconnect.')
  }
  if (reply.error) throw new Error(reply.error)
  return reply
}

export function setAppearance(value, reading = 'regular') {
  document.documentElement.dataset.reading = reading
  const dark = value === 'dark' || (value === 'system' && matchMedia('(prefers-color-scheme:dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]').content = dark ? '#101b19' : '#f8f7f2'
  if (native) system('theme', { value }).catch(() => {})
}

let currentSpeech
export function stop() {
  if (native) system('stop').catch(() => {})
  if (currentSpeech) currentSpeech(false)
  if ('speechSynthesis' in globalThis) speechSynthesis.cancel()
}
const voiceError =
  'No local Spanish voice is available. Download a Spanish voice in your device settings, then try again.'
export async function speak(text, rate = 1, onStart = () => {}) {
  if (native) {
    let started = false
    const start = () => {
      if (!started) {
        started = true
        onStart()
      }
    }
    window.addEventListener('studio-speech-start', start, { once: true })
    try {
      const a = await system('speak', { text, rate })
      if (a.spoken) start()
      return !!a.spoken && !a.cancelled
    } finally {
      window.removeEventListener('studio-speech-start', start)
    }
  }
  stop()
  if (!('speechSynthesis' in globalThis) || !('SpeechSynthesisUtterance' in globalThis))
    throw new Error(voiceError)
  const voices = speechSynthesis.getVoices().filter((v) => v.localService && /^es[-_]/i.test(v.lang))
  const voice = voices.find((v) => /^es[-_]mx$/i.test(v.lang)) || voices[0]
  if (!voice) throw new Error(voiceError)
  return new Promise((resolve, reject) => {
    const u = new SpeechSynthesisUtterance(text)
    u.lang = voice.lang
    u.voice = voice
    u.rate = 0.91 * rate
    let started = false
    const timer = setTimeout(() => {
      end(false, new Error('Audio paused. Check your sound settings and try again.'))
      speechSynthesis.cancel()
    }, 45000)
    function end(ok, error) {
      if (currentSpeech !== end) return
      clearTimeout(timer)
      currentSpeech = null
      u.onstart = u.onerror = u.onend = null
      error ? reject(error) : resolve(ok)
    }
    currentSpeech = end
    u.onstart = () => {
      started = true
      onStart()
    }
    u.onend = () => end(started, started ? null : new Error(voiceError))
    u.onerror = (e) =>
      ['canceled', 'interrupted'].includes(e.error) ? end(false) : end(false, new Error(voiceError))
    speechSynthesis.speak(u)
  })
}

export async function exportText(value, filename) {
  if (native) return (await system('export', { value, filename })).saved
  const href = URL.createObjectURL(new Blob([value], { type: 'application/json' }))
  const a = document.createElement('a')
  a.download = filename
  a.href = href
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 30000)
  return true
}
export async function importText() {
  if (native) return (await system('import')).value
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.hidden = true
    input.oncancel = () => {
      input.remove()
      resolve(null)
    }
    input.onchange = async () => {
      const file = input.files[0]
      input.remove()
      try {
        if (!file) return resolve(null)
        if (file.size > 12 * 1024 * 1024) throw new Error('Choose a backup smaller than 12 MB.')
        resolve(await file.text())
      } catch (e) {
        reject(e)
      }
    }
    document.body.append(input)
    input.click()
  })
}

// Versioned local commits use the same compare-and-swap semantics on Apple
// file storage and IndexedDB. A cancelled or failed write leaves the last version intact.
export const conflict = () =>
  Object.assign(new Error('Another window saved first. Reload its latest work before trying again.'), {
    code: 'storage_conflict',
  })
export async function openStorage() {
  if (native)
    return {
      read: () => system('read'),
      write: async (version, value) => {
        try {
          return (await system('write', { version, value })).version
        } catch (e) {
          if (e.code === 'revision_conflict') throw conflict()
          throw e
        }
      },
      getPairing: async () => (await system('getPairing')).value,
      setPairing: (value) => system('setPairing', { value }),
    }
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('study-studio-locals-v1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('kv')
    req.onerror = () =>
      reject(new Error('Studio needs device storage. Enable site storage or leave private browsing.'))
    req.onsuccess = () => resolve(req.result)
  })
  db.onversionchange = () => db.close()
  function transact(mode, key, update) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode)
      const store = tx.objectStore('kv')
      const req = store.get(key)
      let result, cause
      req.onsuccess = () => {
        try {
          result = update ? update(req.result) : req.result
          if (update) store.put(result, key)
        } catch (e) {
          cause = e
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () =>
        reject(
          cause ||
            new Error('This device could not save your record. Check available storage before leaving.'),
        )
    })
  }
  return {
    read: async () => (await transact('readonly', 'progress')) || { version: 0, value: null },
    write: async (version, value) => {
      const row = await transact('readwrite', 'progress', (old) => {
        if ((old?.version ?? 0) !== version) throw conflict()
        return { version: version + 1, value }
      })
      return row.version
    },
    getPairing: async () => (await transact('readonly', 'pair')) || null,
    setPairing: (value) => transact('readwrite', 'pair', () => value),
  }
}
