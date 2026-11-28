/** Canvas drawing for the dish, oats, salt and slime. Everything is code-drawn. */
import type {Vec} from '../shared/geometry.ts'
import type {Dish, Net} from '../shared/types.ts'

export type View = {cx: number; cy: number; scale: number; dpr: number}

export const COLOR = {
  agarIn: '#F8EBC8',
  agarOut: '#EAD199',
  rim: '#D6C192',
  slime: '#F2C230',
  slimeDeep: '#C9930F',
  slimeHalo: 'rgba(214, 160, 20, 0.22)',
  slimeHi: 'rgba(255, 246, 200, 0.9)',
  oat: '#EBD7A4',
  oatEdge: '#A9843F',
  salt: '#FFFFFF',
  saltEdge: '#AEB8C4',
  ink: '#3B2F1E',
  bad: '#D2462F',
  perfect: '#2F7D4F',
}

/** Slime thickness in mm. */
export const SLIME_W = 1.5

export function makeView(
  w: number,
  h: number,
  radius: number,
  pad: number,
  dpr: number,
): View {
  const scale = (Math.min(w, h) - 2 * pad) / (2 * radius)
  return {cx: w / 2, cy: h / 2, scale, dpr}
}

export function toScreen(v: View, p: Vec): Vec {
  return {x: v.cx + p.x * v.scale, y: v.cy + p.y * v.scale}
}

export function toDish(v: View, x: number, y: number): Vec {
  return {x: (x - v.cx) / v.scale, y: (y - v.cy) / v.scale}
}

/** Deterministic pseudo-random in [0,1) from an integer, for stable textures. */
function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

export function drawDish(
  g: CanvasRenderingContext2D,
  v: View,
  dish: Dish,
): void {
  const r = dish.radius * v.scale
  g.save()
  // Soft shadow under the glass.
  g.fillStyle = 'rgba(40, 28, 10, 0.18)'
  g.beginPath()
  g.arc(v.cx + 2, v.cy + 4, r + 4, 0, Math.PI * 2)
  g.fill()
  const grad = g.createRadialGradient(
    v.cx - r * 0.2,
    v.cy - r * 0.25,
    r * 0.1,
    v.cx,
    v.cy,
    r,
  )
  grad.addColorStop(0, COLOR.agarIn)
  grad.addColorStop(1, COLOR.agarOut)
  g.fillStyle = grad
  g.beginPath()
  g.arc(v.cx, v.cy, r, 0, Math.PI * 2)
  g.fill()
  // Agar grain.
  g.fillStyle = 'rgba(150, 110, 40, 0.07)'
  for (let i = 0; i < 90; i++) {
    const a = hash01(i) * Math.PI * 2
    const d = Math.sqrt(hash01(i + 500)) * (r - 6)
    g.beginPath()
    g.arc(
      v.cx + Math.cos(a) * d,
      v.cy + Math.sin(a) * d,
      0.6 + hash01(i + 900) * 1.4,
      0,
      Math.PI * 2,
    )
    g.fill()
  }
  // Glass rim and highlight.
  g.lineWidth = Math.max(2, 1.2 * v.scale)
  g.strokeStyle = COLOR.rim
  g.beginPath()
  g.arc(v.cx, v.cy, r, 0, Math.PI * 2)
  g.stroke()
  g.lineWidth = Math.max(1, 0.5 * v.scale)
  g.strokeStyle = 'rgba(255, 255, 255, 0.55)'
  g.beginPath()
  g.arc(v.cx, v.cy, r - 0.9 * v.scale, Math.PI * 1.05, Math.PI * 1.55)
  g.stroke()
  g.restore()
}

export function drawSalt(
  g: CanvasRenderingContext2D,
  v: View,
  dish: Dish,
  flash: {index: number; until: number} | undefined,
  t: number,
): void {
  dish.salt.forEach((s, i) => {
    const c = toScreen(v, s)
    const r = s.r * v.scale
    const hot = flash && flash.index === i && t < flash.until
    g.save()
    g.setLineDash([3, 4])
    g.lineWidth = 1
    g.strokeStyle = hot ? COLOR.bad : 'rgba(120, 130, 145, 0.35)'
    g.beginPath()
    g.arc(c.x, c.y, r + 0.9 * v.scale, 0, Math.PI * 2)
    g.stroke()
    g.setLineDash([])
    for (let k = 0; k < 8; k++) {
      const a = hash01(i * 31 + k) * Math.PI * 2
      const d = hash01(i * 17 + k + 3) * r * 0.55
      const size = r * (0.36 + hash01(i * 7 + k) * 0.26)
      g.save()
      g.translate(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d)
      g.rotate(hash01(i * 13 + k) * Math.PI)
      g.fillStyle = COLOR.salt
      g.strokeStyle = hot ? COLOR.bad : COLOR.saltEdge
      g.lineWidth = 1
      g.fillRect(-size / 2, -size / 2, size, size)
      g.strokeRect(-size / 2, -size / 2, size, size)
      g.restore()
    }
    g.restore()
  })
}

export function drawOats(
  g: CanvasRenderingContext2D,
  v: View,
  dish: Dish,
  fed: Set<number>,
  hover: number,
  t: number,
): void {
  dish.oats.forEach((o, i) => {
    const c = toScreen(v, o)
    const rx = 2.5 * v.scale
    const ry = 1.75 * v.scale
    g.save()
    if (!fed.has(i)) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + i)
      g.fillStyle = `rgba(242, 194, 48, ${0.1 + 0.12 * pulse})`
      g.beginPath()
      g.arc(c.x, c.y, (3.6 + pulse * 0.8) * v.scale, 0, Math.PI * 2)
      g.fill()
    }
    if (hover === i) {
      g.strokeStyle = COLOR.slimeDeep
      g.lineWidth = 2
      g.beginPath()
      g.arc(c.x, c.y, 4.2 * v.scale, 0, Math.PI * 2)
      g.stroke()
    }
    const label = dish.labels?.[i]
    if (label) {
      g.save()
      g.font = '600 11px system-ui, -apple-system, sans-serif'
      g.textAlign = 'center'
      g.lineWidth = 3
      g.lineJoin = 'round' // mitred joins put spikes on letters such as M, V and W
      g.strokeStyle = 'rgba(248, 235, 200, 0.95)'
      g.fillStyle = COLOR.ink
      g.strokeText(label, c.x, c.y + ry + 13)
      g.fillText(label, c.x, c.y + ry + 13)
      g.restore()
    }
    g.translate(c.x, c.y)
    g.rotate(hash01(i + 40) * Math.PI)
    g.fillStyle = COLOR.oat
    g.strokeStyle = COLOR.oatEdge
    g.lineWidth = 1.2
    g.beginPath()
    g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
    g.fill()
    g.stroke()
    g.strokeStyle = 'rgba(169, 132, 63, 0.45)'
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(-rx * 0.55, -ry * 0.1)
    g.quadraticCurveTo(0, ry * 0.35, rx * 0.55, -ry * 0.15)
    g.stroke()
    g.restore()
  })
}

type NetStyle = {
  alpha?: number
  width?: number
  stream?: boolean
  color?: string
}

/** The slime network: halo, body, highlight, nodes and streaming specks. */
export function drawNet(
  g: CanvasRenderingContext2D,
  v: View,
  net: Net,
  t: number,
  style: NetStyle = {},
): void {
  const w = (style.width ?? SLIME_W) * v.scale
  const alpha = style.alpha ?? 1
  const pts = net.nodes.map(n => toScreen(v, n))
  g.save()
  g.globalAlpha = alpha
  g.lineCap = 'round'
  g.lineJoin = 'round'
  const pass = (width: number, color: string): void => {
    g.lineWidth = width
    g.strokeStyle = color
    g.beginPath()
    for (const [a, b] of net.edges) {
      const p = pts[a] as Vec
      const q = pts[b] as Vec
      g.moveTo(p.x, p.y)
      g.lineTo(q.x, q.y)
    }
    g.stroke()
  }
  if (style.color) {
    pass(w, style.color)
  } else {
    pass(w * 2.1, COLOR.slimeHalo)
    pass(w * 1.15, COLOR.slimeDeep)
    pass(w * 0.9, COLOR.slime)
    pass(w * 0.3, COLOR.slimeHi)
  }
  // Nodes: the spore breathes, junctions are small knots.
  pts.forEach((p, i) => {
    const node = net.nodes[i]
    if (!node) return
    const r =
      i === 0
        ? w * (1.5 + 0.12 * Math.sin(t * 2))
        : node.oat >= 0
          ? w * 0.85
          : w * 0.7
    g.fillStyle = style.color ?? COLOR.slime
    g.beginPath()
    g.arc(p.x, p.y, r, 0, Math.PI * 2)
    g.fill()
  })
  if (style.stream) {
    // Shuttle streaming: specks flow one way, then the other, like Physarum.
    const dir = Math.sin(t * 0.7) >= 0 ? 1 : -1
    g.fillStyle = 'rgba(255, 252, 225, 0.95)'
    net.edges.forEach(([a, b], e) => {
      const p = pts[a] as Vec
      const q = pts[b] as Vec
      const len = Math.hypot(q.x - p.x, q.y - p.y)
      if (len < 6) return
      for (let k = 0; k < 2; k++) {
        let s = ((t * 38) / len + k / 2 + e * 0.37) % 1
        if (dir < 0) s = 1 - s
        g.beginPath()
        g.arc(
          p.x + (q.x - p.x) * s,
          p.y + (q.y - p.y) * s,
          Math.max(1, w * 0.2),
          0,
          Math.PI * 2,
        )
        g.fill()
      }
    })
  }
  g.restore()
}

/** A tendril being dragged: a wobbly, thinner strand. */
export function drawTendril(
  g: CanvasRenderingContext2D,
  v: View,
  a: Vec,
  b: Vec,
  t: number,
  bad: boolean,
): void {
  const p = toScreen(v, a)
  const q = toScreen(v, b)
  const mx = (p.x + q.x) / 2
  const my = (p.y + q.y) / 2
  const nx = -(q.y - p.y)
  const ny = q.x - p.x
  const len = Math.hypot(nx, ny) || 1
  const wob = Math.sin(t * 9) * Math.min(10, len * 0.06)
  g.save()
  g.lineCap = 'round'
  g.strokeStyle = bad ? COLOR.bad : COLOR.slime
  g.globalAlpha = 0.85
  g.lineWidth = SLIME_W * v.scale * 0.7
  g.setLineDash(bad ? [6, 6] : [])
  g.beginPath()
  g.moveTo(p.x, p.y)
  g.quadraticCurveTo(mx + (nx / len) * wob, my + (ny / len) * wob, q.x, q.y)
  g.stroke()
  g.restore()
}

/** Cut-off slime fading and shrinking away. */
export function drawWither(
  g: CanvasRenderingContext2D,
  v: View,
  segs: [Vec, Vec][],
  progress: number,
): void {
  if (progress >= 1) return
  g.save()
  g.globalAlpha = 1 - progress
  g.lineCap = 'round'
  g.strokeStyle = '#B99A55'
  g.lineWidth = SLIME_W * v.scale * (1 - progress * 0.7)
  g.beginPath()
  for (const [a, b] of segs) {
    const p = toScreen(v, a)
    const q = toScreen(v, b)
    const mx = (p.x + q.x) / 2
    const my = (p.y + q.y) / 2
    const k = 1 - progress * 0.8
    g.moveTo(mx + (p.x - mx) * k, my + (p.y - my) * k)
    g.lineTo(mx + (q.x - mx) * k, my + (q.y - my) * k)
  }
  g.stroke()
  g.restore()
}

/** The perfect network, revealed after setting: a dashed green line. */
export function drawPerfect(
  g: CanvasRenderingContext2D,
  v: View,
  tree: {points: Vec[]; edges: [number, number][]},
): void {
  g.save()
  g.setLineDash([6, 5])
  g.lineCap = 'round'
  g.lineWidth = Math.max(2, 0.55 * v.scale)
  g.strokeStyle = COLOR.perfect
  g.beginPath()
  for (const [a, b] of tree.edges) {
    const p = toScreen(v, tree.points[a] as Vec)
    const q = toScreen(v, tree.points[b] as Vec)
    g.moveTo(p.x, p.y)
    g.lineTo(q.x, q.y)
  }
  g.stroke()
  g.restore()
}

/** Tutorial hand: a fingertip sliding from one point to another. */
export function drawHand(
  g: CanvasRenderingContext2D,
  v: View,
  from: Vec,
  to: Vec,
  t: number,
): void {
  const cycle = (t % 2.2) / 2.2
  const s = Math.min(1, Math.max(0, (cycle - 0.15) / 0.6))
  const ease = s * s * (3 - 2 * s)
  const p = toScreen(v, {
    x: from.x + (to.x - from.x) * ease,
    y: from.y + (to.y - from.y) * ease,
  })
  const fade = cycle > 0.85 ? (1 - cycle) / 0.15 : 1
  g.save()
  g.globalAlpha = 0.85 * fade
  g.fillStyle = 'rgba(59, 47, 30, 0.85)'
  g.strokeStyle = '#FFFFFF'
  g.lineWidth = 2
  g.beginPath()
  g.arc(p.x, p.y, 11, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  g.restore()
}
