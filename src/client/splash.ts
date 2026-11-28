/**
 * Inline view inside the feed. Rules for inline posts: load fast, respond only
 * to taps, never trap scrolling. The canvas here has no input handlers.
 */
import type {StateRsp} from '../shared/api.ts'
import {dishHeading, isDish} from '../shared/dish.ts'
import {formatMM, MEDAL_LABEL} from '../shared/score.ts'
import type {Dish} from '../shared/types.ts'
import {api} from './api.ts'
import {expand, postData} from './platform.ts'
import {
  drawDish,
  drawNet,
  drawOats,
  drawSalt,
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
  const s = dish.oats[dish.spore] as {x: number; y: number}
  drawNet(g, view, {nodes: [{x: s.x, y: s.y, oat: dish.spore}], edges: []}, t)
}

function show(d: Dish): void {
  dish = d
  $('title').textContent = dishHeading(d)
  const date = new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
  $('subtitle').textContent = `${date} · ${d.title}`
  resize()
  requestAnimationFrame(frame)
}

function showStats(s: StateRsp): void {
  const pct = s.stats.growers
    ? Math.round((100 * s.stats.perfects) / s.stats.growers)
    : 0
  $('stats').textContent =
    s.stats.growers > 0
      ? `${s.stats.growers} grown today · ${pct}% perfect`
      : 'Be the first to grow this dish'
  const me = $('me')
  if (s.result) {
    me.textContent = `You: ${MEDAL_LABEL[s.result.result.medal]}, ${formatMM(s.result.result.length)}, #${s.result.result.rank}`
    $('grow-btn').textContent = 'See results'
  } else if (s.me.streak > 0) {
    me.textContent = `Your streak: ${s.me.streak} day${s.me.streak === 1 ? '' : 's'}. Keep it going.`
  } else {
    me.textContent = ''
  }
}

$('grow-btn').addEventListener('click', ev => expand(ev, 'game'))
$('make-btn').addEventListener('click', ev => expand(ev, 'maker'))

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
