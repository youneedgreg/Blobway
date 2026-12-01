/**
 * Inline view inside the feed. Rules for inline posts: load fast, respond only
 * to taps, never trap scrolling. The canvas here has no input handlers.
 */
import {connectRealtime} from '@devvit/web/client'
import type {LiveMessage, StateRsp} from '../shared/api.ts'
import {dishHeading, isDish, labNote} from '../shared/dish.ts'
import {formatMM, MEDAL_LABEL} from '../shared/score.ts'
import type {Dish} from '../shared/types.ts'
import {api} from './api.ts'
import {expand, inReddit, openPost, postData} from './platform.ts'
import {
  drawDish,
  drawHand,
  drawNet,
  drawOats,
  drawSalt,
  drawTendril,
  makeView,
  toScreen,
  type View,
} from './render.ts'

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('preview')
const g = canvas.getContext('2d') as CanvasRenderingContext2D
let dish: Dish | undefined
let view: View | undefined
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
let demoActive = !reduceMotion
const demoStartedAt = performance.now()
let liveChannel: string | undefined

function resize(): void {
  const rect = canvas.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(rect.width * dpr)
  canvas.height = Math.round(rect.height * dpr)
  if (dish) view = makeView(rect.width, rect.height, dish.radius, 4, dpr)
}
new ResizeObserver(resize).observe(canvas)

/** The spore sends out short, curling pseudopods that grow and retract. Never a solution. */
function drawExploring(
  g2: CanvasRenderingContext2D,
  v: View,
  d: Dish,
  t: number,
): void {
  const s = d.oats[d.spore] as {x: number; y: number}
  const c = toScreen(v, s)
  g2.save()
  g2.lineCap = 'round'
  for (let k = 0; k < 5; k++) {
    const base = k * 1.31 + 0.3
    const len = (3 + 3.2 * (0.5 + 0.5 * Math.sin(t * 0.8 + k * 1.9))) * v.scale
    const sway = Math.sin(t * 1.3 + k) * 0.5
    const ex = c.x + Math.cos(base + sway * 0.3) * len
    const ey = c.y + Math.sin(base + sway * 0.3) * len
    const mx = c.x + Math.cos(base + sway) * len * 0.55
    const my = c.y + Math.sin(base + sway) * len * 0.55
    for (const [w, col] of [
      [2.2, 'rgba(214, 160, 20, 0.22)'],
      [1.1, '#C9930F'],
      [0.85, '#F2C230'],
    ] as const) {
      g2.lineWidth = w * v.scale * (k % 2 ? 0.8 : 1)
      g2.strokeStyle = col
      g2.beginPath()
      g2.moveTo(c.x, c.y)
      g2.quadraticCurveTo(mx, my, ex, ey)
      g2.stroke()
    }
  }
  g2.restore()
}

function drawGhostDemo(
  g2: CanvasRenderingContext2D,
  v: View,
  d: Dish,
  now: number,
): void {
  if (!demoActive) return
  const elapsed = (now - demoStartedAt) / 1000
  if (elapsed < 2) return

  const spore = d.oats[d.spore] as {x: number; y: number}
  const targets = d.oats
    .map((oat, index) => ({oat, index}))
    .filter(target => target.index !== d.spore)
    .sort(
      (a, b) =>
        Math.hypot(a.oat.x - spore.x, a.oat.y - spore.y) -
        Math.hypot(b.oat.x - spore.x, b.oat.y - spore.y),
    )
  const first = targets[0]?.oat
  const second = targets[1]?.oat
  if (!first || !second) return

  const demoElapsed = elapsed - 2
  const phase = (demoElapsed % 4.2) / 4.2
  const grow = phase < 0.42
  const firstProgress = grow
    ? Math.min(1, Math.max(0, (phase - 0.08) / 0.34))
    : 1
  const eased = firstProgress * firstProgress * (3 - 2 * firstProgress)
  const firstPoint = {
    x: spore.x + (first.x - spore.x) * eased,
    y: spore.y + (first.y - spore.y) * eased,
  }
  drawTendril(g2, v, spore, firstPoint, elapsed, false)

  if (grow) {
    drawHand(g2, v, spore, first, elapsed)
  } else {
    const midpoint = {
      x: (spore.x + first.x) / 2,
      y: (spore.y + first.y) / 2,
    }
    const branchProgress = Math.min(1, Math.max(0, (phase - 0.42) / 0.32))
    const branchEase =
      branchProgress * branchProgress * (3 - 2 * branchProgress)
    const branch = {
      x: midpoint.x + (first.x - midpoint.x) * (branchEase - 0.5) * 0.16,
      y: midpoint.y + (first.y - midpoint.y) * (branchEase - 0.5) * 0.16,
    }
    g2.save()
    g2.lineCap = 'round'
    g2.strokeStyle = '#F2C230'
    g2.lineWidth = 1.5 * v.scale
    g2.beginPath()
    g2.moveTo(v.cx + spore.x * v.scale, v.cy + spore.y * v.scale)
    g2.lineTo(v.cx + branch.x * v.scale, v.cy + branch.y * v.scale)
    g2.stroke()
    g2.restore()
    drawTendril(g2, v, branch, second, elapsed, false)
    drawHand(g2, v, branch, second, elapsed)
  }
}

function frame(): void {
  if (!reduceMotion) requestAnimationFrame(frame)
  if (!dish || !view) return
  const t = performance.now() / 1000
  g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0)
  g.clearRect(0, 0, canvas.width, canvas.height)
  drawDish(g, view, dish)
  drawSalt(g, view, dish, undefined, t)
  drawOats(g, view, dish, new Set([dish.spore]), -1, t)
  drawExploring(g, view, dish, t)
  drawGhostDemo(g, view, dish, performance.now())
  const s = dish.oats[dish.spore] as {x: number; y: number}
  drawNet(g, view, {nodes: [{x: s.x, y: s.y, oat: dish.spore}], edges: []}, t)
}

function show(d: Dish): void {
  dish = d
  canvas.setAttribute(
    'aria-label',
    `${dishHeading(d)}. A petri dish with ${d.oats.length} oats and ${d.salt.length} salt areas.`,
  )
  $('title').textContent = dishHeading(d)
  const date = new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
  const attribution = d.by
    ? `Made by u/${d.by}`
    : d.labels
      ? 'Real map'
      : d.title
  $('subtitle').textContent = `${date} · ${attribution}`
  const lab = labNote(d.number)
  const labEl = $('lab-note')
  if (d.number > 0) {
    labEl.replaceChildren()
    labEl.append(document.createTextNode(`${lab.text} `))
    const source = document.createElement('a')
    source.href = lab.url
    source.target = '_blank'
    source.rel = 'noopener noreferrer'
    source.textContent = lab.source
    labEl.append(source)
  } else {
    labEl.textContent =
      'Lab note: practice dishes test the same growing, branching and salt rules.'
  }
  resize()
  if (inReddit && liveChannel !== d.id) {
    liveChannel = d.id
    connectRealtime<LiveMessage>({
      channel: d.id,
      onMessage(message) {
        if (message.kind !== 'set') return
        const existing = $('stats').textContent ?? ''
        $('stats').textContent =
          `${existing}${existing ? ' · ' : ''}Just set: ${message.medal}`
      },
    })
  }
  requestAnimationFrame(frame)
}

function showStats(s: StateRsp): void {
  const pct = s.stats.growers
    ? Math.round((100 * s.stats.perfects) / s.stats.growers)
    : 0
  $('stats').textContent =
    s.stats.growers > 0
      ? `${s.stats.growers} grown today · ${s.stats.growing} growing now · ${pct}% perfect`
      : s.stats.growing > 0
        ? `${s.stats.growing} growing now · Be the first to finish`
        : 'Be the first to grow this dish'
  const me = $('me')
  const meAvatar = $('me-avatar')
  meAvatar.textContent = s.me.username
    ? s.me.username.slice(0, 1).toUpperCase()
    : ''
  meAvatar.style.backgroundImage = s.me.avatarUrl
    ? `url("${s.me.avatarUrl}")`
    : 'none'
  if (s.result) {
    me.textContent = `You: ${MEDAL_LABEL[s.result.result.medal]}, ${formatMM(s.result.result.length)}, #${s.result.result.rank}`
    $('grow-btn').textContent = 'See results'
  } else if (s.me.streak > 0) {
    me.textContent = `Your streak: ${s.me.streak} day${s.me.streak === 1 ? '' : 's'}. Keep it going.`
  } else {
    me.textContent = ''
  }
  const firstAvatar = $('first-avatar')
  const firstPerfect = $('first-perfect')
  if (s.stats.firstPerfect) {
    firstPerfect.textContent = `First perfect: u/${s.stats.firstPerfect}`
    firstAvatar.textContent = s.stats.firstPerfect.slice(0, 1).toUpperCase()
    firstAvatar.style.backgroundImage = s.stats.firstPerfectAvatarUrl
      ? `url("${s.stats.firstPerfectAvatarUrl}")`
      : 'none'
  } else {
    firstPerfect.textContent = 'The first perfect is still up for grabs'
    firstAvatar.textContent = ''
    firstAvatar.style.backgroundImage = 'none'
  }
  const list = $('archive-list')
  list.replaceChildren(
    ...s.archive.map(entry => {
      const li = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'archive-entry'
      const status = entry.medal
        ? ` · ${MEDAL_LABEL[entry.medal]}${entry.late ? ' · late' : ''}`
        : ' · not played'
      button.textContent = `#${entry.number} · ${entry.date} · ${entry.title}${status}`
      button.addEventListener('click', () => openPost(entry.postId))
      li.append(button)
      return li
    }),
  )
}

$('grow-btn').addEventListener('click', ev => expand(ev, 'game'))
$('make-btn').addEventListener('click', ev => expand(ev, 'maker'))
$('archive-btn').addEventListener('click', () => {
  $('archive').hidden = false
})
$('archive-close').addEventListener('click', () => {
  $('archive').hidden = true
})
for (const target of [$('preview'), $('grow-btn'), $('make-btn')]) {
  target.addEventListener('pointerdown', () => {
    demoActive = false
  })
}

const pd = postData()
if (isDish(pd)) show(pd)
void api.state().then(res => {
  if (!res.ok) {
    if (!dish) $('stats').textContent = 'Could not load this dish.'
    return
  }
  if (!dish) show(res.data.dish)
  showStats(res.data)
})

window.setInterval(() => {
  if (document.hidden) return
  void api.state().then(res => {
    if (res.ok) showStats(res.data)
  })
}, 20_000)
