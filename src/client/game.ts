/** The expanded game view: grow, cut, contract, set, and the result card. */
import {connectRealtime} from '@devvit/web/client'
import type {LiveMessage, ResultRsp, StateRsp} from '../shared/api.ts'
import {dishHeading, isDish, labNote} from '../shared/dish.ts'
import {dist, type Vec} from '../shared/geometry.ts'
import {
  connectedOats,
  cut,
  decodeNet,
  encodeNet,
  type GrowFrom,
  type GrowTo,
  grow,
  hitSlime,
  isComplete,
  netLength,
  newNet,
  pruneBuds,
  relax,
  settle,
  sourcePoint,
  tidy,
} from '../shared/network.ts'
import {formatMM, MEDAL_LABEL, medalFor, overPercent} from '../shared/score.ts'
import type {CompactNet, Dish, Net} from '../shared/types.ts'
import {api} from './api.ts'
import {isMuted, setMuted, sfx, unlockAudio} from './audio.ts'
import {journey} from './journeys.ts'
import {
  askLogin,
  expand,
  inReddit,
  openPost,
  postData,
  share,
  toast,
} from './platform.ts'
import {
  drawDish,
  drawHand,
  drawNet,
  drawOats,
  drawPerfect,
  drawSalt,
  drawTendril,
  drawWither,
  makeView,
  toDish,
  type View,
} from './render.ts'

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T

const canvas = $<HTMLCanvasElement>('board')
const g = canvas.getContext('2d') as CanvasRenderingContext2D
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

type Drag = {
  pointerId: number
  from: GrowFrom
  origin: Vec
  pointer: Vec
  downAt: number
  moved: number
  target: GrowTo | undefined
  hoverOat: number
}

const S = {
  dish: undefined as Dish | undefined,
  state: undefined as StateRsp | undefined,
  net: undefined as Net | undefined,
  history: [] as Net[],
  moves: 0,
  started: false,
  drag: undefined as Drag | undefined,
  withered: [] as {segs: [Vec, Vec][]; t0: number}[],
  contractFrames: 0,
  saltFlash: undefined as {index: number; until: number} | undefined,
  view: undefined as View | undefined,
  result: undefined as ResultRsp | undefined,
  others: [] as Net[],
  shownLength: 0,
  busy: false,
  tutorial: readTutorial(),
  openedAt: 0,
  firstTendrilMs: undefined as number | undefined,
  avatarUrl: undefined as string | undefined,
  avatarName: '',
  avatarImage: undefined as HTMLImageElement | undefined,
  avatarReady: false,
  crowdText: '',
  lastLiveSetAt: 0,
}

function readTutorial(): number {
  try {
    return Number(localStorage.getItem('bw:tutorial') ?? 0)
  } catch {
    return 0
  }
}

function saveTutorial(step: number): void {
  S.tutorial = step
  try {
    localStorage.setItem('bw:tutorial', String(step))
  } catch {
    // ignore
  }
}

function now(): number {
  return performance.now() / 1000
}

// ---------------------------------------------------------------- layout

function resize(): void {
  const rect = canvas.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
  canvas.width = Math.round(rect.width * dpr)
  canvas.height = Math.round(rect.height * dpr)
  if (S.dish) S.view = makeView(rect.width, rect.height, S.dish.radius, 10, dpr)
}
new ResizeObserver(resize).observe(canvas)

// ---------------------------------------------------------------- HUD

function hud(): void {
  const dish = S.dish
  const net = S.net
  if (!dish || !net) return
  const fed = connectedOats(net).size
  const total = dish.oats.length
  const len = netLength(net)
  S.shownLength += (len - S.shownLength) * 0.25
  const complete = isComplete(net, dish)
  const over = overPercent(len, dish.perfect)
  const text = $('meter-text')
  if (S.result) {
    text.textContent = `Set: ${formatMM(S.result.result.length)} · perfect ${formatMM(dish.perfect)}`
  } else if (complete) {
    const medal = medalFor(len, dish.perfect)
    text.textContent =
      medal === 'perfect'
        ? `${formatMM(S.shownLength)} · perfect!`
        : `${formatMM(S.shownLength)} · ${over.toFixed(1)}% over perfect`
  } else {
    text.textContent = `${fed} of ${total} oats fed · ${formatMM(S.shownLength)}`
  }
  canvas.setAttribute(
    'aria-label',
    S.result
      ? `Petri dish. Result set. ${fed} of ${total} oats fed.`
      : `Petri dish. ${fed} of ${total} oats fed. ${total - fed} oats remain.`,
  )
  const fill = $('meter-fill')
  const ratio = complete ? Math.max(0, 1 - over / 15) : fed / total
  fill.style.width = `${Math.round(ratio * 100)}%`
  fill.classList.toggle(
    'done',
    complete && medalFor(len, dish.perfect) === 'perfect',
  )
  const setBtn = $<HTMLButtonElement>('set-btn')
  setBtn.disabled = !complete || S.busy || Boolean(S.result)
  setBtn.classList.toggle('ready', complete && !S.result)
  $<HTMLButtonElement>('undo-btn').disabled =
    S.history.length === 0 || Boolean(S.result)
  $<HTMLButtonElement>('reset-btn').disabled =
    net.edges.length === 0 || Boolean(S.result)
}

let hintTimer = 0
function hint(text: string, ms = 2200): void {
  const el = $('toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(hintTimer)
  hintTimer = window.setTimeout(() => {
    el.hidden = true
  }, ms)
}

// ---------------------------------------------------------------- drawing

function drawAvatarMark(v: View, net: Net): void {
  if (!S.result || !S.avatarName) return
  const spore = net.nodes[0]
  if (!spore) return
  const p = {
    x: v.cx + spore.x * v.scale,
    y: v.cy + spore.y * v.scale,
  }
  const radius = Math.max(9, 7 * v.scale)
  g.save()
  g.beginPath()
  g.arc(p.x, p.y, radius, 0, Math.PI * 2)
  g.closePath()
  g.clip()
  if (S.avatarReady && S.avatarImage) {
    g.drawImage(
      S.avatarImage,
      p.x - radius,
      p.y - radius,
      radius * 2,
      radius * 2,
    )
  } else {
    g.fillStyle = '#F2C230'
    g.fillRect(p.x - radius, p.y - radius, radius * 2, radius * 2)
    g.fillStyle = '#3B2F1E'
    g.font = `700 ${Math.max(10, radius)}px system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(S.avatarName.slice(0, 1).toUpperCase(), p.x, p.y)
  }
  g.restore()
  g.save()
  g.strokeStyle = '#FFFFFF'
  g.lineWidth = 2
  g.beginPath()
  g.arc(p.x, p.y, radius, 0, Math.PI * 2)
  g.stroke()
  g.restore()
}

function frame(): void {
  requestAnimationFrame(frame)
  const v = S.view
  const dish = S.dish
  const net = S.net
  if (!v || !dish || !net) return
  const t = now()
  if (S.contractFrames > 0) {
    for (let k = 0; k < (reduceMotion ? 6 : 2); k++) relax(net, dish, 0.35)
    tidy(net, dish)
    S.contractFrames--
    if (S.contractFrames === 0) settle(net, dish)
  }
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0)
  g.clearRect(0, 0, canvas.width, canvas.height)
  drawDish(g, v, dish)
  if (S.result) {
    for (const o of S.others)
      drawNet(g, v, o, t, {alpha: 0.16, width: 1.1, color: '#C9930F'})
    drawPerfect(g, v, S.result.perfect)
  }
  drawSalt(g, v, dish, S.saltFlash, t)
  for (const w of S.withered) drawWither(g, v, w.segs, (t - w.t0) / 0.45)
  S.withered = S.withered.filter(w => t - w.t0 < 0.45)
  drawOats(g, v, dish, connectedOats(net), S.drag?.hoverOat ?? -1, t)
  drawNet(g, v, net, t, {stream: !reduceMotion})
  drawAvatarMark(v, net)
  if (S.drag && S.drag.moved > 0.8) {
    const bad = S.drag.target ? false : !insideAgar(S.drag.pointer)
    drawTendril(g, v, S.drag.origin, snapPoint(S.drag), t, bad)
  }
  drawTutorial(t)
  hud()
}

function insideAgar(p: Vec): boolean {
  const dish = S.dish as Dish
  return Math.hypot(p.x, p.y) < dish.radius - 1.5
}

function snapPoint(d: Drag): Vec {
  const dish = S.dish as Dish
  if (d.target?.kind === 'oat') return dish.oats[d.target.oat] as Vec
  return d.pointer
}

function drawTutorial(t: number): void {
  const v = S.view
  const dish = S.dish
  const net = S.net
  if (!v || !dish || !net || S.result || S.drag || S.tutorial >= 2) return
  const fed = connectedOats(net)
  const free = dish.oats.map((o, i) => ({o, i})).filter(x => !fed.has(x.i))
  if (free.length === 0) return
  const nearest = (p: Vec) =>
    free.reduce((a, b) => (dist(b.o, p) < dist(a.o, p) ? b : a))
  if (net.edges.length === 0) {
    const spore = net.nodes[0] as Vec
    drawHand(g, v, spore, nearest(spore).o, t)
    $('hint').textContent = 'Drag from the slime to an oat'
    $('hint').hidden = false
  } else if (S.tutorial === 1 && net.edges.length >= 1) {
    const [a, b] = net.edges[0] as [number, number]
    const mid = {
      x: ((net.nodes[a] as Vec).x + (net.nodes[b] as Vec).x) / 2,
      y: ((net.nodes[a] as Vec).y + (net.nodes[b] as Vec).y) / 2,
    }
    drawHand(g, v, mid, nearest(mid).o, t)
    $('hint').textContent = 'Now drag from the middle of a tendril to branch'
    $('hint').hidden = false
  }
}

// ---------------------------------------------------------------- input

function pointerDish(ev: PointerEvent): Vec {
  const rect = canvas.getBoundingClientRect()
  return toDish(S.view as View, ev.clientX - rect.left, ev.clientY - rect.top)
}

function reachMm(px: number): number {
  return px / (S.view as View).scale
}

canvas.addEventListener('pointerdown', ev => {
  unlockAudio()
  const dish = S.dish
  const net = S.net
  if (!dish || !net || !S.view || S.result || S.busy) return
  if (S.contractFrames > 0) {
    settle(net, dish)
    S.contractFrames = 0
  }
  const p = pointerDish(ev)
  const from = hitSlime(net, p, Math.max(3, reachMm(22)))
  if (!from) {
    const fed = connectedOats(net)
    const onOat = dish.oats.findIndex(
      (o, i) => !fed.has(i) && dist(o, p) < Math.max(4, reachMm(24)),
    )
    if (onOat >= 0) hint('Grow from the yellow slime, not from the oat')
    return
  }
  canvas.setPointerCapture(ev.pointerId)
  S.drag = {
    pointerId: ev.pointerId,
    from,
    origin: sourcePoint(net, from) as Vec,
    pointer: p,
    downAt: performance.now(),
    moved: 0,
    target: undefined,
    hoverOat: -1,
  }
})

canvas.addEventListener('pointermove', ev => {
  const d = S.drag
  const dish = S.dish
  const net = S.net
  if (!d || ev.pointerId !== d.pointerId || !dish || !net) return
  const p = pointerDish(ev)
  d.pointer = p
  d.moved = Math.max(d.moved, dist(p, d.origin))
  const fed = connectedOats(net)
  let best = -1
  let bestD = Math.max(4, reachMm(26))
  dish.oats.forEach((o, i) => {
    if (fed.has(i)) return
    const dd = dist(o, p)
    if (dd < bestD) {
      bestD = dd
      best = i
    }
  })
  d.hoverOat = best
  d.target =
    best >= 0
      ? {kind: 'oat', oat: best}
      : insideAgar(p)
        ? {kind: 'point', p}
        : undefined
})

function endDrag(ev: PointerEvent, cancelled: boolean): void {
  const d = S.drag
  if (!d || ev.pointerId !== d.pointerId) return
  S.drag = undefined
  const dish = S.dish as Dish
  const net = S.net as Net
  if (cancelled) return
  const quick = performance.now() - d.downAt < 300
  if (d.moved < Math.max(1.2, reachMm(9)) && quick && d.from.kind === 'edge') {
    // A tap on a tendril cuts it.
    const res = cut(net, dish, d.from.edge)
    pushHistory()
    S.net = res.net
    S.moves++
    S.withered.push({segs: res.withered, t0: now()})
    S.contractFrames = 40
    sfx.cut()
    journey.interaction('cut')
    return
  }
  if (d.moved < Math.max(1.2, reachMm(9)) || !d.target) return
  const before = connectedOats(net).size
  const edgesBefore = net.edges.length
  const r = grow(net, dish, d.from, d.target)
  if (!r.ok) {
    if (r.reason === 'salt') {
      const idx = dish.salt.findIndex(s => {
        const a = r.from
        const b = r.to
        const t = Math.max(
          0,
          Math.min(
            1,
            ((s.x - a.x) * (b.x - a.x) + (s.y - a.y) * (b.y - a.y)) /
              ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1),
          ),
        )
        return (
          Math.hypot(a.x + (b.x - a.x) * t - s.x, a.y + (b.y - a.y) * t - s.y) <
          s.r + 1
        )
      })
      S.saltFlash = {index: Math.max(0, idx), until: now() + 0.8}
      hint('Slime will not cross salt. Grow around it.')
      sfx.blocked()
    } else if (r.reason === 'outside') {
      hint('Stay inside the dish')
    }
    return
  }
  pushHistory()
  S.net = r.net
  S.moves++
  S.contractFrames = reduceMotion ? 10 : 55
  if (!S.started) {
    S.started = true
    journey.start()
  }
  const after = connectedOats(r.net).size
  if (after > before) {
    sfx.fed()
    navigator.vibrate?.(8)
    journey.progress(after, dish.oats.length)
  } else {
    sfx.grow()
  }
  // Tutorial: first tendril done -> show branching; first branch done -> finished.
  if (S.tutorial === 0 && edgesBefore === 0 && r.net.edges.length >= 1) {
    S.firstTendrilMs = Math.max(0, Math.round(performance.now() - S.openedAt))
    journey.interaction('first_tendril', `${S.firstTendrilMs}ms`)
    saveTutorial(1)
  } else if (S.tutorial === 1 && d.from.kind === 'edge') {
    saveTutorial(2)
    $('hint').hidden = true
    hint('Branch points slide to the shortest spot by themselves')
  }
  if (S.tutorial >= 2) $('hint').hidden = true
}

canvas.addEventListener('pointerup', ev => endDrag(ev, false))
canvas.addEventListener('pointercancel', ev => endDrag(ev, true))

function pushHistory(): void {
  if (!S.net) return
  S.history.push(structuredClone(S.net))
  if (S.history.length > 60) S.history.shift()
}

$('undo-btn').addEventListener('click', () => {
  const prev = S.history.pop()
  if (!prev || S.result) return
  S.net = prev
  S.contractFrames = 0
  journey.interaction('undo')
})

$('reset-btn').addEventListener('click', () => {
  if (!S.dish || !S.net || S.result) return
  pushHistory()
  S.withered.push({
    segs: S.net.edges.map(([a, b]) => [
      S.net?.nodes[a] as Vec,
      S.net?.nodes[b] as Vec,
    ]),
    t0: now(),
  })
  S.net = newNet(S.dish)
  journey.interaction('reset')
})

$('mute-btn').addEventListener('click', () => {
  setMuted(!isMuted())
  paintMute()
})
function paintMute(): void {
  const b = $('mute-btn')
  b.textContent = isMuted() ? 'Sound off' : 'Sound on'
  b.setAttribute('aria-pressed', String(isMuted()))
}

$('help-btn').addEventListener('click', () => {
  $('help').hidden = false
  journey.interaction('help')
})
$('help-close').addEventListener('click', () => {
  $('help').hidden = true
})

window.addEventListener('keydown', ev => {
  if (ev.key === 'z' && (ev.metaKey || ev.ctrlKey)) $('undo-btn').click()
})

// ---------------------------------------------------------------- set

$('set-btn').addEventListener('click', () => void doSet())

async function doSet(): Promise<void> {
  const dish = S.dish
  if (!dish || !S.net || S.busy || S.result) return
  if (!S.state?.me.loggedIn) {
    saveDraft()
    hint('Log in to save your result. Your network is kept.', 4000)
    askLogin()
    return
  }
  S.busy = true
  settle(S.net, dish)
  const net = settle(pruneBuds(S.net, dish), dish)
  S.net = net
  const res = await api.set({net: encodeNet(net), moves: S.moves})
  S.busy = false
  if (!res.ok) {
    if (res.error.needLogin) {
      saveDraft()
      askLogin()
      return
    }
    hint(`Could not set: ${res.error.error}`, 4000)
    return
  }
  clearDraft()
  showResult(res.data)
  journey.end(res.data.result.medal === 'perfect', res.data.result.length)
  if (res.data.result.medal === 'perfect') sfx.perfect()
}

function draftKey(): string {
  return `bw:draft:${S.dish?.id}`
}
function saveDraft(): void {
  try {
    if (S.net)
      sessionStorage.setItem(
        draftKey(),
        JSON.stringify({net: encodeNet(S.net), moves: S.moves}),
      )
  } catch {
    // ignore
  }
}
function clearDraft(): void {
  try {
    sessionStorage.removeItem(draftKey())
  } catch {
    // ignore
  }
}
function loadDraft(dish: Dish): {net: Net; moves: number} | undefined {
  try {
    const raw = sessionStorage.getItem(`bw:draft:${dish.id}`)
    if (!raw) return undefined
    const d = JSON.parse(raw) as {net: CompactNet; moves: number}
    return {net: decodeNet(d.net, dish), moves: d.moves}
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------- result card

function drawResultPicture(r: ResultRsp, dish: Dish): void {
  const canvas = $<HTMLCanvasElement>('result-picture')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = '#F8EBC8'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#3B2F1E'
  ctx.font = '700 42px system-ui, sans-serif'
  ctx.textBaseline = 'top'
  ctx.fillText(
    dish.number > 0 ? `Blobway #${dish.number}` : 'Blobway practice',
    36,
    32,
  )
  ctx.font = '800 64px system-ui, sans-serif'
  ctx.fillStyle =
    r.result.medal === 'perfect'
      ? '#2F7D4F'
      : r.result.medal === 'close'
        ? '#C9930F'
        : '#3B2F1E'
  ctx.fillText(MEDAL_LABEL[r.result.medal], 36, 104)
  ctx.fillStyle = '#3B2F1E'
  ctx.font = '700 28px system-ui, sans-serif'
  ctx.fillText(
    `${dish.oats.length} oats · ${formatMM(r.result.length)} · ${r.result.moves} moves`,
    36,
    196,
  )
  ctx.font = '600 22px system-ui, sans-serif'
  ctx.fillStyle = '#7A6949'
  ctx.fillText(
    r.me.streak > 1 ? `${r.me.streak}-day streak` : 'A new dish every day',
    36,
    242,
  )
  ctx.fillStyle = '#F2C230'
  ctx.beginPath()
  ctx.arc(650, 180, 70, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#3B2F1E'
  ctx.font = '800 34px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('Blobway', 650, 180)
  ctx.textAlign = 'start'
  ctx.textBaseline = 'alphabetic'
}

function showResult(r: ResultRsp): void {
  const dish = S.dish as Dish
  S.result = r
  drawResultPicture(r, dish)
  S.others = r.others.map(c => decodeNet(c, dish))
  S.avatarUrl = r.me.avatarUrl
  S.avatarName = r.me.username ?? ''
  S.avatarReady = false
  S.avatarImage = undefined
  if (S.avatarUrl) {
    const image = new Image()
    image.onload = () => {
      if (S.avatarUrl === r.me.avatarUrl) S.avatarReady = true
    }
    image.src = S.avatarUrl
    S.avatarImage = image
  }
  $('hint').hidden = true
  const pct =
    r.stats.growers > 0
      ? Math.round((100 * r.stats.perfects) / r.stats.growers)
      : 0
  $('card-medal').textContent = MEDAL_LABEL[r.result.medal]
  $('card-medal').dataset.medal = r.result.medal
  $('card-length').textContent =
    r.result.medal === 'perfect'
      ? `${formatMM(r.result.length)}, the shortest possible`
      : `${formatMM(r.result.length)}, ${r.result.over.toFixed(1)}% over the perfect ${formatMM(dish.perfect)}`
  $('card-rank').textContent =
    `#${r.result.rank} of ${r.total} · ${r.result.moves} moves`
  if (r.result.late) {
    $('card-rank').textContent = `Late set · ${$('card-rank').textContent}`
  }
  $('card-streak').textContent =
    r.me.streak > 0
      ? `${r.me.streak}-day streak (best ${r.me.bestStreak})`
      : 'Come back tomorrow to start a streak'
  const lab = labNote(dish.number)
  const cardLab = $('card-lab')
  if (dish.number > 0) {
    cardLab.replaceChildren()
    cardLab.append(document.createTextNode(`${lab.text} `))
    const source = document.createElement('a')
    source.href = lab.url
    source.target = '_blank'
    source.rel = 'noopener noreferrer'
    source.textContent = lab.source
    cardLab.append(source)
  } else {
    cardLab.textContent =
      'Lab note: practice dishes test the same growing, branching and salt rules.'
  }
  $('card-crowd').textContent =
    r.stats.firstPerfect !== null
      ? `${pct}% found the perfect network. First: u/${r.stats.firstPerfect}`
      : `${pct}% found the perfect network so far`
  S.crowdText = $('card-crowd').textContent
  const bars = $('card-hist')
  bars.replaceChildren()
  const max = Math.max(1, ...r.stats.histogram)
  const labels = ['Perfect', '<1%', '<2%', '<5%', '<10%', '10%+']
  r.stats.histogram.forEach((n, i) => {
    const col = document.createElement('div')
    col.className = 'hcol'
    const bar = document.createElement('div')
    bar.className = 'hbar'
    bar.style.height = `${Math.round((n / max) * 100)}%`
    const lab = document.createElement('span')
    lab.textContent = labels[i] ?? ''
    col.title = `${labels[i]}: ${n}`
    col.append(bar, lab)
    bars.append(col)
  })
  const top = $('card-top')
  top.replaceChildren(
    ...r.top.slice(0, 5).map((row, i) => {
      const li = document.createElement('li')
      const avatar = document.createElement('span')
      avatar.className = 'avatar'
      avatar.setAttribute('aria-hidden', 'true')
      avatar.textContent = row.name.slice(0, 1).toUpperCase()
      if (row.avatarUrl)
        avatar.style.backgroundImage = `url("${row.avatarUrl}")`
      const copy = document.createElement('span')
      copy.textContent = `${i + 1}. u/${row.name} · ${formatMM(row.length)}`
      li.append(avatar, copy)
      return li
    }),
  )
  $('league-place').textContent =
    r.league.rank > 0
      ? `#${r.league.rank} of ${r.league.total} · ${r.league.points} points`
      : 'No league points this week yet'
  $('league-top').replaceChildren(
    ...r.league.top.map((row, i) => {
      const li = document.createElement('li')
      li.textContent = `${i + 1}. u/${row.name} · ${row.points} pts · ${row.solveSeconds}s`
      return li
    }),
  )
  const commentBtn = $<HTMLButtonElement>('comment-btn')
  commentBtn.hidden = !r.canComment || !inReddit
  commentBtn.disabled = r.commented
  commentBtn.textContent = r.commented
    ? 'Result commented'
    : 'Comment my result'
  const subBtn = $<HTMLButtonElement>('sub-btn')
  subBtn.hidden = !inReddit
  subBtn.disabled = r.me.subscribed
  subBtn.textContent = r.me.subscribed
    ? 'Subscribed'
    : 'Subscribe for tomorrow’s dish'
  $('prev-btn').hidden = !S.state?.prevPostId || !inReddit
  $('card').hidden = false
}

$('comment-btn').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('comment-btn')
  b.disabled = true
  const res = await api.comment()
  if (res.ok) {
    b.textContent = 'Result commented'
    toast('Your result is in the comments')
    journey.interaction('comment')
  } else {
    b.disabled = false
    hint(`Could not comment: ${res.error.error}`)
  }
})

$('sub-btn').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('sub-btn')
  b.disabled = true
  const res = await api.subscribe()
  if (res.ok) {
    b.textContent = 'Subscribed'
    journey.interaction('subscribe')
  } else {
    b.disabled = false
  }
})

$('share-btn').addEventListener('click', () => {
  if (S.result) {
    void share(S.result.share)
    journey.interaction('share')
  }
})

$('picture-btn').addEventListener('click', () => {
  const canvas = $<HTMLCanvasElement>('result-picture')
  canvas.toBlob(blob => {
    if (!blob) {
      toast('Could not create the picture')
      return
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    const dish = S.dish
    link.download =
      dish && dish.number > 0
        ? `blobway-${dish.number}.png`
        : 'blobway-result.png'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, 'image/png')
})

$('make-btn').addEventListener('click', ev => expand(ev, 'maker'))

$('prev-btn').addEventListener('click', () => {
  if (S.state?.prevPostId) openPost(S.state.prevPostId)
})

$('card-hide').addEventListener('click', () => {
  $('card').hidden = true
  $('card-show').hidden = false
})
$('card-show').addEventListener('click', () => {
  $('card').hidden = false
  $('card-show').hidden = true
})

$('result-tab').addEventListener('click', () => {
  $('result-tab').setAttribute('aria-selected', 'true')
  $('league-tab').setAttribute('aria-selected', 'false')
  $('league-view').hidden = true
  $('card-hist').hidden = false
  $('card-top').hidden = false
})
$('league-tab').addEventListener('click', () => {
  $('league-tab').setAttribute('aria-selected', 'true')
  $('result-tab').setAttribute('aria-selected', 'false')
  $('league-view').hidden = false
  $('card-hist').hidden = true
  $('card-top').hidden = true
})

// ---------------------------------------------------------------- boot

async function boot(): Promise<void> {
  paintMute()
  const pd = postData()
  if (isDish(pd)) startDish(pd)
  const res = await api.state()
  if (!res.ok) {
    if (!S.dish)
      $('loading').textContent = `Could not load the dish: ${res.error.error}`
    return
  }
  S.state = res.data
  if (!S.dish) startDish(res.data.dish)
  if (inReddit) {
    connectRealtime<LiveMessage>({
      channel: res.data.dish.id,
      onMessage(message) {
        if (message.kind !== 'set') return
        const now = performance.now()
        if (now - S.lastLiveSetAt < 10_000) return
        S.lastLiveSetAt = now
        $('card-crowd').textContent =
          `${S.crowdText} · Just set: ${message.medal}${message.rank ? `, #${message.rank}` : ''}`
      },
    })
  }
  window.setInterval(() => {
    if (document.hidden) return
    void api.state().then(poll => {
      if (!poll.ok) return
      S.state = poll.data
      const crowd = $('card-crowd')
      if (poll.data.result) {
        crowd.textContent = `${poll.data.stats.growing} growing now · ${S.crowdText}`
      } else {
        crowd.textContent = `${poll.data.stats.growing} growing now`
      }
    })
  }, 20_000)
  $('dish-sub').textContent = subtitle(res.data)
  if (res.data.result) {
    S.net = decodeNet(res.data.result.mine, res.data.dish)
    showResult(res.data.result)
  } else {
    void api.start()
  }
  journey.ready()
}

function startDish(dish: Dish): void {
  S.dish = dish
  S.openedAt = performance.now()
  const draft = loadDraft(dish)
  S.net = draft?.net ?? newNet(dish)
  S.moves = draft?.moves ?? 0
  $('dish-title').textContent = dishHeading(dish)
  $('loading').hidden = true
  resize()
  if (draft) hint('Your network from before logging in is back. Tap Set.', 4000)
}

function subtitle(s: StateRsp): string {
  const d = new Date(`${s.dish.date}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
  return `${d} · ${s.dish.title} · ${s.stats.growers} grown`
}

// Test hook for the local harness and the browser checks. Not present on Reddit.
if (!inReddit) {
  ;(globalThis as unknown as {__bw: unknown}).__bw = {
    state: () => ({
      dish: S.dish,
      net: S.net,
      view: S.view,
      result: S.result,
      moves: S.moves,
      tutorial: S.tutorial,
      firstTendrilMs: S.firstTendrilMs,
    }),
  }
}

requestAnimationFrame(frame)
void boot()
