/**
 * The player's slime network: growing, cutting, contracting and checking it.
 *
 * Invariants kept by every operation here:
 * - node 0 is the spore oat and every node is connected to it (a tree);
 * - leaves are oats or "buds" (junctions the player dropped on bare agar);
 * - no edge passes through salt (closer than salt radius + SALT_MARGIN);
 * - every node is inside the dish.
 */
import {
  angleAt,
  closestOnSegment,
  dist,
  isFiniteVec,
  lerp,
  round,
  segmentDistance,
  type Vec,
} from './geometry.ts'
import type {CompactNet, Dish, Net, NetNode} from './types.ts'

/** Slime keeps this far (mm) from a salt crystal's edge. */
export const SALT_MARGIN = 0.9
/** Nodes stay this far (mm) inside the dish rim. */
export const RIM_MARGIN = 1
/** Junctions closer than this (mm) to a neighbour merge into it. */
export const MERGE_TOL = 0.05
/** A bend this close to straight (radians short of pi) straightens out. */
export const STRAIGHT_TOL = 0.004
/** Branching this close (mm) to an end of a tendril grows from that end. */
export const SNAP_TO_END = 1.4
/** Shortest tendril a player can grow (mm). */
export const MIN_GROW = 1.5

export type GrowFrom =
  | {kind: 'node'; node: number}
  | {kind: 'edge'; edge: number; t: number}
export type GrowTo = {kind: 'oat'; oat: number} | {kind: 'point'; p: Vec}
export type GrowFail = 'salt' | 'loop' | 'outside' | 'too-short' | 'bad-source'
export type GrowResult =
  | {ok: true; net: Net; source: number; target: number}
  | {ok: false; reason: GrowFail; from: Vec; to: Vec}

export function newNet(dish: Dish): Net {
  const spore = dish.oats[dish.spore] as Vec
  return {nodes: [{x: spore.x, y: spore.y, oat: dish.spore}], edges: []}
}

export function cloneNet(net: Net): Net {
  return {
    nodes: net.nodes.map(n => ({x: n.x, y: n.y, oat: n.oat})),
    edges: net.edges.map(([a, b]) => [a, b] as [number, number]),
  }
}

function node(net: Net, i: number): NetNode {
  const n = net.nodes[i]
  if (!n) throw Error(`no node ${i}`)
  return n
}

export function netLength(net: Net): number {
  let len = 0
  for (const [a, b] of net.edges) len += dist(node(net, a), node(net, b))
  return len
}

export function degrees(net: Net): number[] {
  const d = net.nodes.map(() => 0)
  for (const [a, b] of net.edges) {
    d[a] = (d[a] as number) + 1
    d[b] = (d[b] as number) + 1
  }
  return d
}

export function neighbours(net: Net): number[][] {
  const nb: number[][] = net.nodes.map(() => [])
  for (const [a, b] of net.edges) {
    ;(nb[a] as number[]).push(b)
    ;(nb[b] as number[]).push(a)
  }
  return nb
}

export function connectedOats(net: Net): Set<number> {
  const s = new Set<number>()
  for (const n of net.nodes) if (n.oat >= 0) s.add(n.oat)
  return s
}

export function isComplete(net: Net, dish: Dish): boolean {
  return connectedOats(net).size === dish.oats.length
}

export function insideDish(p: Vec, dish: Dish, margin = RIM_MARGIN): boolean {
  return Math.sqrt(p.x * p.x + p.y * p.y) <= dish.radius - margin
}

/** The salt crystal a straight tendril from a to b would cross, if any. */
export function saltHit(
  a: Vec,
  b: Vec,
  dish: Dish,
  margin = SALT_MARGIN,
): number {
  for (let i = 0; i < dish.salt.length; i++) {
    const s = dish.salt[i] as {x: number; y: number; r: number}
    if (segmentDistance(s, a, b) < s.r + margin) return i
  }
  return -1
}

export function sourcePoint(net: Net, from: GrowFrom): Vec | undefined {
  if (from.kind === 'node') {
    const n = net.nodes[from.node]
    return n ? {x: n.x, y: n.y} : undefined
  }
  const e = net.edges[from.edge]
  if (!e) return undefined
  return lerp(node(net, e[0]), node(net, e[1]), from.t)
}

/** Grow a straight tendril from the slime to an oat or to bare agar (a bud). */
export function grow(
  net0: Net,
  dish: Dish,
  from0: GrowFrom,
  to: GrowTo,
): GrowResult {
  let from = from0
  const origin = sourcePoint(net0, from)
  const target: Vec | undefined =
    to.kind === 'oat' ? dish.oats[to.oat] : {x: to.p.x, y: to.p.y}
  if (!origin || !target) {
    return {
      ok: false,
      reason: 'bad-source',
      from: origin ?? {x: 0, y: 0},
      to: target ?? {x: 0, y: 0},
    }
  }
  if (to.kind === 'oat' && connectedOats(net0).has(to.oat)) {
    return {ok: false, reason: 'loop', from: origin, to: target}
  }
  if (to.kind === 'point' && !insideDish(target, dish)) {
    return {ok: false, reason: 'outside', from: origin, to: target}
  }
  if (dist(origin, target) < MIN_GROW) {
    return {ok: false, reason: 'too-short', from: origin, to: target}
  }
  if (saltHit(origin, target, dish) >= 0) {
    return {ok: false, reason: 'salt', from: origin, to: target}
  }
  const net = cloneNet(net0)
  // Branching very near an end of a tendril grows from that end instead.
  if (from.kind === 'edge') {
    const e = net.edges[from.edge] as [number, number]
    const a = node(net, e[0])
    const b = node(net, e[1])
    if (dist(origin, a) < SNAP_TO_END) from = {kind: 'node', node: e[0]}
    else if (dist(origin, b) < SNAP_TO_END) from = {kind: 'node', node: e[1]}
  }
  let source: number
  if (from.kind === 'node') {
    source = from.node
  } else {
    const [a, b] = net.edges[from.edge] as [number, number]
    source = net.nodes.length
    net.nodes.push({x: origin.x, y: origin.y, oat: -1})
    net.edges[from.edge] = [a, source]
    net.edges.push([source, b])
  }
  const s = node(net, source)
  if (saltHit(s, target, dish) >= 0) {
    return {ok: false, reason: 'salt', from: origin, to: target}
  }
  const targetIndex = net.nodes.length
  net.nodes.push({
    x: target.x,
    y: target.y,
    oat: to.kind === 'oat' ? to.oat : -1,
  })
  net.edges.push([source, targetIndex])
  return {ok: true, net, source, target: targetIndex}
}

/** Remove every node not connected to the spore and renumber. */
function keepSporeComponent(net: Net): {net: Net; lost: [Vec, Vec][]} {
  const nb = neighbours(net)
  const seen = new Uint8Array(net.nodes.length)
  const stack = [0]
  seen[0] = 1
  while (stack.length > 0) {
    const i = stack.pop() as number
    for (const j of nb[i] as number[]) {
      if (!seen[j]) {
        seen[j] = 1
        stack.push(j)
      }
    }
  }
  const remap = new Map<number, number>()
  const nodes: NetNode[] = []
  net.nodes.forEach((n, i) => {
    if (seen[i]) {
      remap.set(i, nodes.length)
      nodes.push(n)
    }
  })
  const edges: [number, number][] = []
  const lost: [Vec, Vec][] = []
  for (const [a, b] of net.edges) {
    if (seen[a] && seen[b])
      edges.push([remap.get(a) as number, remap.get(b) as number])
    else lost.push([node(net, a), node(net, b)])
  }
  return {net: {nodes, edges}, lost}
}

/** Cut a tendril. Everything no longer joined to the spore withers. */
export function cut(
  net0: Net,
  dish: Dish,
  edge: number,
): {net: Net; withered: [Vec, Vec][]} {
  const e = net0.edges[edge]
  if (!e) return {net: net0, withered: []}
  const net = cloneNet(net0)
  const cutSeg: [Vec, Vec] = [node(net, e[0]), node(net, e[1])]
  net.edges.splice(edge, 1)
  const kept = keepSporeComponent(net)
  tidy(kept.net, dish)
  return {net: kept.net, withered: [cutSeg, ...kept.lost]}
}

/** Remove a node, rewiring nothing. Callers fix edges first. */
function dropNode(net: Net, i: number): void {
  net.nodes.splice(i, 1)
  net.edges = net.edges.map(
    ([a, b]) => [a > i ? a - 1 : a, b > i ? b - 1 : b] as [number, number],
  )
}

function hasEdge(net: Net, a: number, b: number): boolean {
  return net.edges.some(
    ([p, q]) => (p === a && q === b) || (p === b && q === a),
  )
}

/**
 * Structural clean-up after contraction: merge junctions that reached a
 * neighbour, and straighten junctions that are now just a bend.
 * Returns true when anything changed.
 */
export function tidy(net: Net, dish: Dish): boolean {
  let changedAny = false
  for (let guard = 0; guard < 200; guard++) {
    let changed = false
    const nb = neighbours(net)
    // 1. A junction sitting on a neighbour merges into it (oats win).
    for (let i = 1; i < net.nodes.length && !changed; i++) {
      const ni = node(net, i)
      if (ni.oat >= 0) continue
      for (const j of nb[i] as number[]) {
        const nj = node(net, j)
        if (dist(ni, nj) > MERGE_TOL) continue
        const others = (nb[i] as number[]).filter(k => k !== j)
        if (others.some(k => hasEdge(net, j, k))) continue
        if (
          others.some(
            k => saltHit(nj, node(net, k), dish, SALT_MARGIN - 0.05) >= 0,
          )
        )
          continue
        net.edges = net.edges
          .filter(([a, b]) => !((a === i && b === j) || (a === j && b === i)))
          .map(
            ([a, b]) => [a === i ? j : a, b === i ? j : b] as [number, number],
          )
        dropNode(net, i)
        changed = true
        break
      }
    }
    // 2. A two-way junction that is (nearly) straight becomes one tendril.
    if (!changed) {
      const deg = degrees(net)
      for (let i = 1; i < net.nodes.length && !changed; i++) {
        const ni = node(net, i)
        if (ni.oat >= 0 || deg[i] !== 2) continue
        const [a, b] = nb[i] as [number, number]
        const pa = node(net, a)
        const pb = node(net, b)
        if (angleAt(ni, pa, pb) < Math.PI - STRAIGHT_TOL) continue
        if (saltHit(pa, pb, dish, SALT_MARGIN - 0.05) >= 0) continue
        if (hasEdge(net, a, b)) continue
        net.edges = net.edges.filter(([p, q]) => p !== i && q !== i)
        net.edges.push([a, b])
        dropNode(net, i)
        changed = true
      }
    }
    if (!changed) break
    changedAny = true
  }
  return changedAny
}

function clearOfSalt(p: Vec, others: Vec[], dish: Dish): boolean {
  if (!insideDish(p, dish)) return false
  for (const q of others) if (saltHit(p, q, dish) >= 0) return false
  return true
}

/**
 * One contraction pass (Gauss-Seidel, damped Weiszfeld). Junctions joined to
 * two or more tendrils slide to shorten the network; buds stay put; salt and
 * the dish rim block movement. Returns the largest move in mm.
 */
export function relax(net: Net, dish: Dish, alpha = 1): number {
  const nb = neighbours(net)
  let maxMove = 0
  for (let i = 1; i < net.nodes.length; i++) {
    const ni = node(net, i)
    if (ni.oat >= 0) continue
    const list = nb[i] as number[]
    if (list.length < 2) continue
    let sw = 0
    let sx = 0
    let sy = 0
    const pts: Vec[] = []
    for (const j of list) {
      const nj = node(net, j)
      pts.push(nj)
      const d = Math.max(dist(ni, nj), 1e-6)
      sw += 1 / d
      sx += nj.x / d
      sy += nj.y / d
    }
    const tx = sx / sw
    const ty = sy / sw
    let f = alpha
    let cand = {x: ni.x + (tx - ni.x) * f, y: ni.y + (ty - ni.y) * f}
    if (!clearOfSalt(cand, pts, dish)) {
      // Back off until the move is legal (the start position always is).
      let lo = 0
      let hi = f
      for (let k = 0; k < 10; k++) {
        const mid = (lo + hi) / 2
        const p = {x: ni.x + (tx - ni.x) * mid, y: ni.y + (ty - ni.y) * mid}
        if (clearOfSalt(p, pts, dish)) lo = mid
        else hi = mid
      }
      f = lo
      cand = {x: ni.x + (tx - ni.x) * f, y: ni.y + (ty - ni.y) * f}
    }
    const mv = Math.abs(cand.x - ni.x) + Math.abs(cand.y - ni.y)
    if (mv > maxMove) maxMove = mv
    ni.x = cand.x
    ni.y = cand.y
  }
  return maxMove
}

/** Contract to rest: relax and tidy until nothing moves. */
export function settle(net: Net, dish: Dish, maxIter = 4000): Net {
  for (let it = 0; it < maxIter; it++) {
    const mv = relax(net, dish, 1)
    const changed = tidy(net, dish)
    if (mv < 1e-7 && !changed) break
  }
  return net
}

/** Remove buds (junction leaves) left on bare agar. */
export function pruneBuds(net0: Net, dish: Dish): Net {
  const net = cloneNet(net0)
  for (let guard = 0; guard < 500; guard++) {
    const deg = degrees(net)
    const i = net.nodes.findIndex(
      (n, k) => k > 0 && n.oat < 0 && (deg[k] as number) <= 1,
    )
    if (i < 0) break
    net.edges = net.edges.filter(([a, b]) => a !== i && b !== i)
    dropNode(net, i)
  }
  tidy(net, dish)
  return net
}

/**
 * Hit-test a point against the slime. Whichever is genuinely closer wins: a
 * node (an oat, a junction, a bud) or a point along a tendril. A node wins
 * ties within 0.75 mm, so touching right on a junction picks the junction.
 */
export function hitSlime(
  net: Net,
  p: Vec,
  reach: number,
): GrowFrom | undefined {
  let nodeHit: {node: number; d: number} | undefined
  net.nodes.forEach((n, i) => {
    const d = dist(n, p)
    if (d <= reach && (!nodeHit || d < nodeHit.d)) nodeHit = {node: i, d}
  })
  let edgeHit: {edge: number; t: number; d: number} | undefined
  net.edges.forEach(([a, b], e) => {
    const c = closestOnSegment(p, node(net, a), node(net, b))
    if (c.d <= reach && (!edgeHit || c.d < edgeHit.d))
      edgeHit = {edge: e, t: c.t, d: c.d}
  })
  if (edgeHit && (!nodeHit || edgeHit.d + 0.75 < nodeHit.d)) {
    return {kind: 'edge', edge: edgeHit.edge, t: edgeHit.t}
  }
  if (nodeHit) return {kind: 'node', node: nodeHit.node}
  return edgeHit ? {kind: 'edge', edge: edgeHit.edge, t: edgeHit.t} : undefined
}

export function encodeNet(net: Net): CompactNet {
  return {
    n: net.nodes.map(
      n => [round(n.x), round(n.y), n.oat] as [number, number, number],
    ),
    e: net.edges.map(([a, b]) => [a, b] as [number, number]),
  }
}

/** Build a network from its wire form. Oat positions come from the dish, never the wire. */
export function decodeNet(c: CompactNet, dish: Dish): Net {
  return {
    nodes: c.n.map(([x, y, oat]) => {
      const o = oat >= 0 ? dish.oats[oat] : undefined
      return o ? {x: o.x, y: o.y, oat} : {x, y, oat: -1}
    }),
    edges: c.e.map(([a, b]) => [a, b] as [number, number]),
  }
}

export type Check =
  | {ok: true; net: Net; length: number}
  | {ok: false; error: string}

/**
 * Server-side check of a submitted network. The server recomputes the length
 * itself; nothing the client claims about length is trusted.
 */
export function checkNet(raw: unknown, dish: Dish): Check {
  const fail = (error: string): Check => ({ok: false, error})
  if (typeof raw !== 'object' || raw === null) return fail('not an object')
  const c = raw as {n?: unknown; e?: unknown}
  if (!Array.isArray(c.n) || !Array.isArray(c.e))
    return fail('missing nodes or edges')
  const maxNodes = 3 * dish.oats.length + 4
  if (c.n.length < dish.oats.length || c.n.length > maxNodes)
    return fail('wrong node count')
  if (c.e.length !== c.n.length - 1) return fail('not a tree')
  const seenOat = new Set<number>()
  for (const item of c.n) {
    if (!Array.isArray(item) || item.length !== 3) return fail('bad node')
    const [x, y, oat] = item as unknown[]
    if (
      !Number.isInteger(oat) ||
      (oat as number) < -1 ||
      (oat as number) >= dish.oats.length
    ) {
      return fail('bad oat index')
    }
    if ((oat as number) >= 0) {
      if (seenOat.has(oat as number)) return fail('oat used twice')
      seenOat.add(oat as number)
    } else if (
      !isFiniteVec({x, y}) ||
      !insideDish({x: x as number, y: y as number}, dish, RIM_MARGIN - 0.05)
    ) {
      return fail('junction outside the dish')
    }
  }
  if (seenOat.size !== dish.oats.length)
    return fail('not every oat is connected')
  const first = c.n[0] as unknown[]
  if (first[2] !== dish.spore) return fail('node 0 must be the spore')
  const pairs = new Set<string>()
  for (const item of c.e) {
    if (!Array.isArray(item) || item.length !== 2) return fail('bad edge')
    const [a, b] = item as unknown[]
    if (!Number.isInteger(a) || !Number.isInteger(b)) return fail('bad edge')
    if ((a as number) < 0 || (b as number) < 0) return fail('bad edge')
    if ((a as number) >= c.n.length || (b as number) >= c.n.length || a === b)
      return fail('bad edge')
    const key = (a as number) < (b as number) ? `${a}-${b}` : `${b}-${a}`
    if (pairs.has(key)) return fail('duplicate edge')
    pairs.add(key)
  }
  const net = decodeNet(c as CompactNet, dish)
  // Connected (with n-1 edges this also means acyclic).
  const nb = neighbours(net)
  const seen = new Uint8Array(net.nodes.length)
  const stack = [0]
  seen[0] = 1
  let count = 1
  while (stack.length > 0) {
    const i = stack.pop() as number
    for (const j of nb[i] as number[]) {
      if (!seen[j]) {
        seen[j] = 1
        count++
        stack.push(j)
      }
    }
  }
  if (count !== net.nodes.length) return fail('network is not connected')
  for (const [a, b] of net.edges) {
    // Rounding to 0.01 mm on the wire can nudge a tendril; allow 0.1 mm.
    if (saltHit(node(net, a), node(net, b), dish, SALT_MARGIN - 0.1) >= 0) {
      return fail('a tendril crosses salt')
    }
  }
  return {ok: true, net, length: netLength(net)}
}
