/**
 * Daily dishes: a seeded layout of oats (and on some days salt) on a 90 mm
 * petri dish, plus its exact shortest network.
 *
 * The same date and secret always give the same dish, so the server can
 * rebuild any day's puzzle. The secret lives in Redis, so nobody can compute
 * tomorrow's dish from the public source code.
 */
import {dist, round, segmentDistance, type Vec} from './geometry.ts'
import {SALT_MARGIN} from './network.ts'
import {rngFor} from './rng.ts'
import {
  greedyLength,
  minimumSpanningTree,
  type SteinerTree,
  steinerTree,
} from './steiner.ts'
import type {Dish, DishStyle, Salt} from './types.ts'

export const DISH_RADIUS = 45
/** Oats are placed inside this radius. */
export const OAT_ZONE = 37
/** Minimum distance between oats (mm): keeps targets thumb-sized on a phone. */
export const OAT_SPACING = 9
/** Dish #1 is this UTC date. Change it to your launch day. */
export const DISH_EPOCH = '2026-11-25'

type DayPlan = {
  oats: number
  styles: DishStyle[]
  salt: number
  /** Minimum saving of the perfect network over straight links (0.04 = 4%). */
  minGain: number
  /** Greedy play must miss perfect by at least this fraction (0 = no rule). */
  trap: number
}

/** Difficulty by UTC weekday, Sunday = 0. Monday is gentle, the weekend is big. */
export const WEEK: Record<number, DayPlan> = {
  1: {oats: 5, styles: ['scatter', 'ring'], salt: 0, minGain: 0.035, trap: 0},
  2: {
    oats: 6,
    styles: ['scatter', 'clusters', 'ring'],
    salt: 0,
    minGain: 0.04,
    trap: 0,
  },
  3: {
    oats: 6,
    styles: ['scatter', 'lattice'],
    salt: 2,
    minGain: 0.04,
    trap: 0.004,
  },
  4: {
    oats: 7,
    styles: ['scatter', 'ring', 'clusters'],
    salt: 0,
    minGain: 0.045,
    trap: 0.006,
  },
  5: {
    oats: 7,
    styles: ['lattice', 'scatter'],
    salt: 2,
    minGain: 0.045,
    trap: 0.006,
  },
  6: {
    oats: 8,
    styles: ['scatter', 'clusters', 'lattice'],
    salt: 0,
    minGain: 0.05,
    trap: 0.008,
  },
  0: {
    oats: 8,
    styles: ['ring', 'scatter'],
    salt: 3,
    minGain: 0.05,
    trap: 0.008,
  },
}

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
]
const STYLE_TITLE: Record<DishStyle, string> = {
  scatter: 'Scattered',
  ring: 'Ring of',
  clusters: 'Clusters of',
  lattice: 'Grid of',
  custom: 'Custom',
  map: 'Map of',
}

/** Daily number: 1 on the epoch date (the server stores the install day as the epoch). */
export function dayNumber(date: string, epoch = DISH_EPOCH): number {
  const ms = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${epoch}T00:00:00Z`)
  return Math.floor(ms / 86_400_000) + 1
}

/** Heading for any dish: daily number, maker credit, or practice. */
export function dishHeading(d: {number: number; by?: string}): string {
  if (d.number > 0) return `Blobway #${d.number}`
  if (d.by) return `Dish by u/${d.by}`
  return 'Blobway practice'
}

export function utcDate(t = Date.now()): string {
  return new Date(t).toISOString().slice(0, 10)
}

export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

function inZone(p: Vec): boolean {
  return Math.sqrt(p.x * p.x + p.y * p.y) <= OAT_ZONE
}

function spaced(p: Vec, pts: Vec[]): boolean {
  return pts.every(q => dist(p, q) >= OAT_SPACING)
}

function layout(
  style: DishStyle,
  n: number,
  rnd: () => number,
): Vec[] | undefined {
  const pts: Vec[] = []
  const tryAdd = (p: Vec): void => {
    if (pts.length < n && inZone(p) && spaced(p, pts)) pts.push(p)
  }
  if (style === 'ring') {
    const r = 22 + rnd() * 11
    const off = rnd() * Math.PI * 2
    for (let i = 0; i < n; i++) {
      const a = off + (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.35
      const rr = r + (rnd() - 0.5) * 5
      tryAdd({x: rr * Math.cos(a), y: rr * Math.sin(a)})
    }
  } else if (style === 'clusters') {
    const k = n >= 7 ? 3 : 2
    const centres: Vec[] = []
    for (let tries = 0; centres.length < k && tries < 200; tries++) {
      const r = 14 + rnd() * 16
      const a = rnd() * Math.PI * 2
      const c = {x: r * Math.cos(a), y: r * Math.sin(a)}
      if (centres.every(q => dist(c, q) > 26)) centres.push(c)
    }
    for (let tries = 0; pts.length < n && tries < 2000; tries++) {
      const c = centres[tries % centres.length] as Vec
      const r = 4 + rnd() * 9
      const a = rnd() * Math.PI * 2
      tryAdd({x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a)})
    }
  } else if (style === 'lattice') {
    const step = 14 + rnd() * 4
    const rot = rnd() * Math.PI
    const grid: Vec[] = []
    for (let i = -3; i <= 3; i++) {
      for (let j = -3; j <= 3; j++) {
        const x0 = (i + (j % 2 ? 0.5 : 0)) * step
        const y0 = j * step * 0.866
        const x = x0 * Math.cos(rot) - y0 * Math.sin(rot) + (rnd() - 0.5) * 3
        const y = x0 * Math.sin(rot) + y0 * Math.cos(rot) + (rnd() - 0.5) * 3
        if (inZone({x, y})) grid.push({x, y})
      }
    }
    // Pick a random connected-looking patch: grow from a random lattice point.
    const startIdx = Math.floor(rnd() * grid.length)
    const start = grid[startIdx]
    if (!start) return undefined
    grid.sort(
      (p, q) => dist(p, start) - dist(q, start) + (rnd() - 0.5) * step * 0.9,
    )
    for (const p of grid) tryAdd(p)
  } else {
    for (let tries = 0; pts.length < n && tries < 4000; tries++) {
      const r = OAT_ZONE * Math.sqrt(rnd())
      const a = rnd() * Math.PI * 2
      tryAdd({x: r * Math.cos(a), y: r * Math.sin(a)})
    }
  }
  if (pts.length < n) return undefined
  return pts.map(p => ({x: round(p.x), y: round(p.y)}))
}

/** Place salt on tempting straight paths that the perfect network avoids. */
function placeSalt(
  oats: Vec[],
  tree: SteinerTree,
  count: number,
  rnd: () => number,
): Salt[] {
  if (count <= 0) return []
  const segs: [Vec, Vec][] = tree.edges.map(([a, b]) => [
    tree.points[a] as Vec,
    tree.points[b] as Vec,
  ])
  const mst = minimumSpanningTree(oats)
  const candidates: {c: Vec; r: number; score: number}[] = []
  const lines: [Vec, Vec, number][] = mst.edges.map(([a, b]) => [
    oats[a] as Vec,
    oats[b] as Vec,
    2,
  ])
  for (let i = 0; i < oats.length; i++) {
    for (let j = i + 1; j < oats.length; j++)
      lines.push([oats[i] as Vec, oats[j] as Vec, 1])
  }
  for (const [a, b, weight] of lines) {
    for (const t of [0.5, 0.4, 0.6]) {
      for (const r of [3.4, 2.9, 2.4]) {
        const c = {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t}
        if (Math.sqrt(c.x * c.x + c.y * c.y) + r > DISH_RADIUS - 4) continue
        if (oats.some(o => dist(o, c) < r + 3.4)) continue
        if (
          segs.some(
            ([p, q]) => segmentDistance(c, p, q) < r + SALT_MARGIN + 0.8,
          )
        )
          continue
        candidates.push({c, r, score: weight * 10 + r + rnd()})
      }
    }
  }
  candidates.sort((p, q) => q.score - p.score)
  const out: Salt[] = []
  for (const cand of candidates) {
    if (out.length >= count) break
    if (out.some(s => dist(s, cand.c) < s.r + cand.r + 2.5)) continue
    out.push({x: round(cand.c.x), y: round(cand.c.y), r: cand.r})
  }
  return out
}

export type DishWithTree = {dish: Dish; tree: SteinerTree; greedy: number}

/** Build and solve a dish from its oats, salt and spore. Used by every dish source. */
export function finishDish(
  base: Omit<Dish, 'perfect' | 'straight' | 'v'>,
  tree?: SteinerTree,
): DishWithTree {
  const t = tree ?? steinerTree(base.oats)
  const dish: Dish = {
    v: 1,
    ...base,
    perfect: round(t.length),
    straight: round(minimumSpanningTree(base.oats).length),
  }
  return {dish, tree: t, greedy: greedyLength(base.oats, base.spore)}
}

/** The dish for a UTC date. Deterministic for a given secret. */
export function dailyDish(
  date: string,
  secret: string,
  epoch = DISH_EPOCH,
): DishWithTree {
  const plan = WEEK[weekday(date)] as DayPlan
  const number = dayNumber(date, epoch)
  let fallback: DishWithTree | undefined
  let fallbackScore = Number.NEGATIVE_INFINITY
  for (let attempt = 0; attempt < 60; attempt++) {
    const rnd = rngFor('dish', secret, date, String(attempt))
    const style = plan.styles[
      Math.floor(rnd() * plan.styles.length)
    ] as DishStyle
    const oats = layout(style, plan.oats, rnd)
    if (!oats) continue
    const tree = steinerTree(oats)
    const salt = placeSalt(oats, tree, plan.salt, rnd)
    if (salt.length < plan.salt) continue
    // The spore: the oat nearest the middle, so slime grows outwards.
    let spore = 0
    oats.forEach((o, i) => {
      const p = oats[spore] as Vec
      if (o.x * o.x + o.y * o.y < p.x * p.x + p.y * p.y) spore = i
    })
    const words = NUMBER_WORDS[plan.oats] ?? String(plan.oats)
    const title =
      style === 'scatter'
        ? `Scattered ${words}`
        : `${STYLE_TITLE[style]} ${words}`
    const built = finishDish(
      {
        id: `d-${date}`,
        date,
        number,
        title: salt.length ? `${title}, salted` : title,
        style,
        radius: DISH_RADIUS,
        spore,
        oats,
        salt,
      },
      tree,
    )
    const gain = 1 - built.dish.perfect / built.dish.straight
    const trapGap = built.greedy / built.tree.length - 1
    const score = gain + 3 * trapGap
    if (score > fallbackScore) {
      fallbackScore = score
      fallback = built
    }
    if (gain >= plan.minGain && trapGap >= plan.trap) return built
  }
  if (!fallback) throw Error(`could not build a dish for ${date}`)
  return fallback
}

/** A one-off practice dish for testing (mod menu). Not tied to a date. */
export function practiceDish(seed: string, oatCount = 6): DishWithTree {
  const rnd = rngFor('practice', seed)
  for (let attempt = 0; attempt < 40; attempt++) {
    const oats = layout('scatter', oatCount, rnd)
    if (!oats) continue
    return finishDish({
      id: `p-${seed}`,
      date: utcDate(),
      number: 0,
      title: `Practice, ${NUMBER_WORDS[oatCount] ?? oatCount} oats`,
      style: 'scatter',
      radius: DISH_RADIUS,
      spore: 0,
      oats,
      salt: [],
    })
  }
  throw Error('could not build a practice dish')
}

/** Basic shape check for dish data read back from postData or Redis. */
export function isDish(x: unknown): x is Dish {
  if (typeof x !== 'object' || x === null) return false
  const d = x as Partial<Dish>
  return (
    d.v === 1 &&
    typeof d.id === 'string' &&
    Array.isArray(d.oats) &&
    Array.isArray(d.salt) &&
    typeof d.perfect === 'number' &&
    typeof d.spore === 'number'
  )
}
