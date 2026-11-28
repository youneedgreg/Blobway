/** The dish maker: players place oats and salt, see the shortest network, and post. */
import {Endpoint, type MakeDishReq, type MakeDishRsp} from '../shared/api.ts'
import {DISH_RADIUS, OAT_ZONE} from '../shared/dish.ts'
import {dist, round, type Vec} from '../shared/geometry.ts'
import {checkMakerInput, MAKER, type MakerIssue} from '../shared/maker.ts'
import {formatMM} from '../shared/score.ts'
import type {SteinerTree} from '../shared/steiner.ts'
import type {Dish, Salt} from '../shared/types.ts'
import {apiSuffix, askLogin, inReddit, openPost} from './platform.ts'
import {
  drawDish,
  drawNet,
  drawOats,
  drawPerfect,
  drawSalt,
  makeView,
  toDish,
  toScreen,
  type View,
} from './render.ts'

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('board')
const g = canvas.getContext('2d') as CanvasRenderingContext2D

type Grab = {
  kind: 'oat' | 'salt'
  index: number
  pointerId: number
  moved: number
  isNew: boolean
  downAt: number
}

const M = {
  oats: [] as Vec[],
  salt: [] as Salt[],
  mode: 'oat' as 'oat' | 'salt',
  saltSize: 1,
  grab: undefined as Grab | undefined,
  view: undefined as View | undefined,
  issues: [] as MakerIssue[],
  tree: undefined as SteinerTree | undefined,
  measuring: false,
  posting: false,
}

function resize(): void {
  const rect = canvas.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
  canvas.width = Math.round(rect.width * dpr)
  canvas.height = Math.round(rect.height * dpr)
  M.view = makeView(rect.width, rect.height, DISH_RADIUS, 10, dpr)
}
new ResizeObserver(resize).observe(canvas)

/** A dish object for drawing; the spore is the oat nearest the middle, as when posted. */
function previewDish(): Dish {
  let spore = 0
  M.oats.forEach((o, i) => {
    const p = M.oats[spore] as Vec
    if (o.x * o.x + o.y * o.y < p.x * p.x + p.y * p.y) spore = i
  })
  return {
    v: 1,
    id: 'preview',
    date: '',
    number: 0,
    title: '',
    style: 'custom',
    radius: DISH_RADIUS,
    spore,
    oats: M.oats,
    salt: M.salt,
    perfect: 0,
    straight: 0,
  }
}

function frame(): void {
  requestAnimationFrame(frame)
  const v = M.view
  if (!v) return
  const t = performance.now() / 1000
  const dish = previewDish()
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0)
  g.clearRect(0, 0, canvas.width, canvas.height)
  drawDish(g, v, dish)
  // Faint ring: where oats may go.
  g.save()
  g.setLineDash([4, 6])
  g.strokeStyle = 'rgba(169, 132, 63, 0.35)'
  g.beginPath()
  g.arc(v.cx, v.cy, OAT_ZONE * v.scale, 0, Math.PI * 2)
  g.stroke()
  g.restore()
  if (M.tree && !M.grab) drawPerfect(g, v, M.tree)
  drawSalt(g, v, dish, undefined, t)
  drawOats(g, v, dish, new Set(), -1, t)
  if (M.oats.length > 0) {
    const s = M.oats[dish.spore] as Vec
    drawNet(g, v, {nodes: [{x: s.x, y: s.y, oat: dish.spore}], edges: []}, t)
  }
  // Ring the items an issue points at.
  for (const issue of M.issues) {
    if (issue.index === undefined) continue
    const item = issue.code.startsWith('salt')
      ? M.salt[issue.index]
      : M.oats[issue.index]
    if (!item) continue
    const p = toScreen(v, item)
    g.save()
    g.strokeStyle = '#D2462F'
    g.lineWidth = 2.5
    g.beginPath()
    g.arc(p.x, p.y, ((item as Salt).r ?? 3) * v.scale + 6, 0, Math.PI * 2)
    g.stroke()
    g.restore()
  }
}

// ---------------------------------------------------------------- editing

function pointerDish(ev: PointerEvent): Vec {
  const rect = canvas.getBoundingClientRect()
  return toDish(M.view as View, ev.clientX - rect.left, ev.clientY - rect.top)
}

function clampTo(p: Vec, r: number): Vec {
  const d = Math.hypot(p.x, p.y)
  if (d <= r) return {x: round(p.x), y: round(p.y)}
  return {x: round((p.x / d) * r), y: round((p.y / d) * r)}
}

canvas.addEventListener('pointerdown', ev => {
  const view = M.view
  if (!view || M.posting) return
  const p = pointerDish(ev)
  const reach = Math.max(4, 24 / view.scale)
  const oat = M.oats.findIndex(o => dist(o, p) < reach)
  const salt = M.salt.findIndex(
    s => dist(s, p) < s.r + Math.max(1.5, 12 / view.scale),
  )
  canvas.setPointerCapture(ev.pointerId)
  const downAt = performance.now()
  if (oat >= 0) {
    M.grab = {
      kind: 'oat',
      index: oat,
      pointerId: ev.pointerId,
      moved: 0,
      isNew: false,
      downAt,
    }
  } else if (salt >= 0) {
    M.grab = {
      kind: 'salt',
      index: salt,
      pointerId: ev.pointerId,
      moved: 0,
      isNew: false,
      downAt,
    }
  } else if (M.mode === 'oat') {
    if (M.oats.length >= MAKER.maxOats) {
      say(`That is the most oats a dish can have (${MAKER.maxOats}).`)
      return
    }
    M.oats.push(clampTo(p, OAT_ZONE))
    M.grab = {
      kind: 'oat',
      index: M.oats.length - 1,
      pointerId: ev.pointerId,
      moved: 0,
      isNew: true,
      downAt,
    }
  } else {
    if (M.salt.length >= MAKER.maxSalt) {
      say(`That is the most salt a dish can have (${MAKER.maxSalt}).`)
      return
    }
    const r = MAKER.saltSizes[M.saltSize] as number
    const c = clampTo(p, DISH_RADIUS - 4 - r)
    M.salt.push({x: c.x, y: c.y, r})
    M.grab = {
      kind: 'salt',
      index: M.salt.length - 1,
      pointerId: ev.pointerId,
      moved: 0,
      isNew: true,
      downAt,
    }
  }
  M.tree = undefined
})

canvas.addEventListener('pointermove', ev => {
  const grab = M.grab
  if (!grab || grab.pointerId !== ev.pointerId) return
  const p = pointerDish(ev)
  if (grab.kind === 'oat') {
    const before = M.oats[grab.index] as Vec
    const next = clampTo(p, OAT_ZONE)
    grab.moved += dist(before, next)
    M.oats[grab.index] = next
  } else {
    const s = M.salt[grab.index] as Salt
    const c = clampTo(p, DISH_RADIUS - 4 - s.r)
    grab.moved += dist(s, c)
    M.salt[grab.index] = {x: c.x, y: c.y, r: s.r}
  }
})

function release(ev: PointerEvent): void {
  const grab = M.grab
  if (!grab || grab.pointerId !== ev.pointerId) return
  M.grab = undefined
  const tap = grab.moved < 1.2 && performance.now() - grab.downAt < 350
  if (tap && !grab.isNew) {
    if (grab.kind === 'oat') M.oats.splice(grab.index, 1)
    else M.salt.splice(grab.index, 1)
  }
  schedule()
}
canvas.addEventListener('pointerup', release)
canvas.addEventListener('pointercancel', release)

// ---------------------------------------------------------------- checking

let timer = 0
function schedule(): void {
  M.measuring = true
  paint()
  clearTimeout(timer)
  timer = window.setTimeout(measure, 120)
}

function measure(): void {
  const {issues, tree} = checkMakerInput({
    oats: M.oats,
    salt: M.salt,
    title: titleValue() || 'x',
  })
  M.issues = issues
  M.tree = tree
  M.measuring = false
  paint()
}

function titleValue(): string {
  return $<HTMLInputElement>('title').value.replace(/\s+/g, ' ').trim()
}

function paint(): void {
  const info = $('info')
  const titleIssue = checkMakerInput({
    oats: [],
    salt: [],
    title: titleValue(),
  }).issues.find(i => i.code === 'title')
  const layoutIssue = M.issues.find(i => i.code !== 'title')
  if (M.measuring) {
    info.textContent = 'Measuring the shortest network...'
  } else if (layoutIssue) {
    info.textContent = layoutIssue.message
  } else if (M.tree) {
    const straight = straightLength(M.oats)
    const saving =
      straight > 0 ? (100 * (1 - M.tree.length / straight)).toFixed(1) : '0'
    info.textContent = `Perfect network ${formatMM(M.tree.length)} · straight links ${formatMM(straight)} · branching saves ${saving}%`
  } else {
    info.textContent = `Place ${MAKER.minOats} to ${MAKER.maxOats} oats.`
  }
  $<HTMLButtonElement>('post-btn').disabled =
    M.posting ||
    M.measuring ||
    Boolean(layoutIssue) ||
    !M.tree ||
    Boolean(titleIssue)
  $('count').textContent =
    `${M.oats.length}/${MAKER.maxOats} oats · ${M.salt.length}/${MAKER.maxSalt} salt`
}

function straightLength(oats: Vec[]): number {
  // Minimum spanning tree length (Prim), shown for comparison.
  const n = oats.length
  if (n < 2) return 0
  const best = new Array<number>(n).fill(Number.POSITIVE_INFINITY)
  const used = new Array<boolean>(n).fill(false)
  best[0] = 0
  let total = 0
  for (let k = 0; k < n; k++) {
    let u = -1
    for (let i = 0; i < n; i++)
      if (!used[i] && (u < 0 || (best[i] as number) < (best[u] as number)))
        u = i
    used[u] = true
    total += best[u] as number
    for (let i = 0; i < n; i++) {
      if (!used[i])
        best[i] = Math.min(
          best[i] as number,
          dist(oats[u] as Vec, oats[i] as Vec),
        )
    }
  }
  return total
}

let sayTimer = 0
function say(text: string): void {
  const el = $('toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(sayTimer)
  sayTimer = window.setTimeout(() => {
    el.hidden = true
  }, 2500)
}

// ---------------------------------------------------------------- controls

function setMode(mode: 'oat' | 'salt'): void {
  M.mode = mode
  $('mode-oat').setAttribute('aria-pressed', String(mode === 'oat'))
  $('mode-salt').setAttribute('aria-pressed', String(mode === 'salt'))
  $('salt-size').hidden = mode !== 'salt'
}
$('mode-oat').addEventListener('click', () => setMode('oat'))
$('mode-salt').addEventListener('click', () => setMode('salt'))
$('salt-size').addEventListener('click', () => {
  M.saltSize = (M.saltSize + 1) % MAKER.saltSizes.length
  $('salt-size').textContent =
    `Size: ${['small', 'medium', 'large'][M.saltSize]}`
})
$('clear-btn').addEventListener('click', () => {
  M.oats = []
  M.salt = []
  M.tree = undefined
  M.issues = []
  paint()
})
$('title').addEventListener('input', () => paint())

$('post-btn').addEventListener('click', () => void post())

async function post(): Promise<void> {
  if (M.posting) return
  M.posting = true
  paint()
  const body: MakeDishReq = {oats: M.oats, salt: M.salt, title: titleValue()}
  let rsp: Response
  try {
    rsp = await fetch(`/${Endpoint.MakeDish}${apiSuffix()}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(body),
    })
  } catch {
    M.posting = false
    say('Could not reach the server. Try again.')
    paint()
    return
  }
  const json = (await rsp.json().catch(() => ({}))) as Partial<MakeDishRsp> & {
    error?: string
    needLogin?: boolean
  }
  M.posting = false
  if (!rsp.ok || !json.postId) {
    if (json.needLogin) askLogin()
    else say(json.error ?? 'Could not post the dish.')
    paint()
    return
  }
  say('Posted. Opening your dish...')
  if (inReddit) openPost(json.postId)
  else {
    const params = new URLSearchParams(location.search)
    params.set('post', json.postId)
    location.href = `splash.html?${params}`
  }
}

// Test hook for the local harness and browser checks. Not present on Reddit.
if (!inReddit) {
  ;(globalThis as unknown as {__maker: unknown}).__maker = {
    state: () => ({
      oats: M.oats,
      salt: M.salt,
      view: M.view,
      tree: M.tree,
      issues: M.issues,
    }),
  }
}

setMode('oat')
paint()
requestAnimationFrame(frame)
