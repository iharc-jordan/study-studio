import { $, $$, list, meta } from './ui.mjs'
// Bounded classroom models. No equipment settings or live data.
const labs = {
  F03: {
    label: 'Energy over time',
    prompt: 'Can a lower rate release the same energy over a longer interval?',
    unit: 'kJ',
    names: [
      ['Constant rate', 'kW', 5, 30, 5, 10],
      ['Duration', 's', 10, 120, 10, 60],
    ],
    value: ([a, b]) => a * b,
    eq: ([a, b]) => a + ' kW × ' + b + ' s',
    limit: 'Constant rate throughout. This does not predict room temperature.',
  },
  F20: {
    label: 'Timed volume',
    prompt: 'What if the same volume arrives in half the time?',
    unit: 'L/min',
    names: [
      ['Collected', 'L', 30, 300, 15, 180],
      ['Elapsed', 's', 15, 120, 5, 45],
    ],
    value: ([a, b]) => (60 * a) / b,
    eq: ([a, b]) => a + ' L ÷ ' + b + ' s × 60',
    limit: 'Interval average only. No pressure is inferred.',
  },
  F21: {
    label: 'Supply and demand',
    prompt: 'Which change would close the gap in this fictional balance?',
    unit: 'L/min',
    names: [
      ['Supply', 'L/min', 200, 600, 20, 360],
      ['Demand', 'L/min', 200, 600, 20, 420],
    ],
    value: ([a, b]) => a - b,
    eq: ([a, b]) => a + ' − ' + b,
    limit: 'Both rates refer to the same period. A negative result indicates a shortfall in this example.',
  },
  F23: {
    label: 'Pressure balance',
    prompt: 'Compare equal elevation losses and gains. What changes sign?',
    unit: 'kPa',
    names: [
      ['Source', 'kPa', 200, 320, 20, 240],
      ['Loss', 'kPa', 10, 60, 10, 30],
      ['Elevation term', 'kPa', -40, 40, 10, -20],
    ],
    value: ([a, b, c]) => a - b + c,
    eq: ([a, b, c]) => a + ' − ' + b + (c < 0 ? ' − ' : ' + ') + Math.abs(c),
    limit:
      'Ideal example. The elevation term is negative uphill and positive downhill. No pump settings or operating advice.',
  },
}
export function labBox(id) {
  const l = labs[id]
  if (!l) return ''
  return `<section class="lab">${meta('Interactive example')}<h3>${l.label}</h3>
 <p>${l.prompt} Predict the change, then adjust a slider.</p>
 ${list(l.names, ([name, unit, min, max, step, v], i) => `<label><span class="between">${name}<b id="v${i}">${v} ${unit}</b></span><input type="range" min="${min}" max="${max}" step="${step}" value="${v}"></label>`)}
 <div class="labout" aria-live="polite"></div><small>${l.limit}</small></section>`
}
export function updateLab(run) {
  const box = $('.lab'),
    l = labs[run?.unit]
  if (!box || !l) return
  const v = $$('.lab input').map((a) => Number(a.value)),
    initial = l.names.map((a) => a[5])
  v.forEach((x, i) => ($('#v' + i).textContent = x + ' ' + l.names[i][1]))
  const a = l.value(initial),
    b = l.value(v),
    scale = Math.max(1, Math.abs(a), Math.abs(b))
  const fmt = (x) => x.toLocaleString('en-US', { maximumFractionDigits: 1 })
  $('.labout').innerHTML =
    `<div class="bars">${list([a, b], (x, i) => `<div><span>${i ? 'Adjusted' : 'Original'}</span><mark style="width:${(100 * Math.abs(x)) / scale}%;background:${x < 0 ? '#ac583d' : i ? '#277460' : '#94b8a7'}"></mark><b>${fmt(x)} ${l.unit}</b></div>`)}</div>
 <div class="eq">${l.eq(v)} ≈ ${fmt(b)} ${l.unit}</div>`
}
