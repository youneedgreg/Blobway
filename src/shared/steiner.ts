/**
 * Euclidean Steiner minimal trees for small point sets (up to ~10 points).
 *
 * Method: Smith's branch and bound over full Steiner topologies
 * (W. D. Smith, "How to find Steiner minimal trees in Euclidean d-space",
 * Algorithmica 7, 1992). Terminals are inserted one at a time into each edge
 * of the current topology. For a fixed topology the tree length is a convex
 * function of the Steiner point positions, so the iteration below reaches the
 * topology's true minimum; a partial topology's minimum never exceeds the
 * minimum of any of its completions, which makes it a valid lower bound.
 *
 * Every Steiner tree topology is a degenerate case of some full topology
 * (Steiner points allowed to sit on top of terminals), so the best full
 * topology, after merging zero-length edges, is the Steiner minimal tree.
 */
import {dist, type Vec} from './geometry.ts'

export type SteinerTree = {
  /** Total length of the tree. */
  length: number
  /** Input terminals first (same order as given), then Steiner points. */
  points: Vec[]
  /** Edges as index pairs into `points`. */
  edges: [number, number][]
  /** True when the branch and bound finished inside its budget. */
  exact: boolean
  /** Topologies whose length was optimised (a cost measure). */
  visited: number
}

export type SolveOptions = {
  /** Stop exploring after this many optimised topologies (default 400k). */
  maxNodes?: number
}

/** Distances below this are treated as this (millimetre scale inputs). */
const EPS = 1e-7

type Work = {
  n: number
  px: Float64Array
  py: Float64Array
}

type Optimised = {length: number; converged: boolean}

/**
 * Minimise the length of a full topology over its Steiner point positions.
 * `edges` holds 2k-3 pairs over ids 0..k-1 (terminals) and n..n+k-3 (Steiner
 * points). `xy` holds Steiner coordinates and is updated in place.
 */
function optimise(
  w: Work,
  k: number,
  edges: Int32Array,
  xy: Float64Array,
  maxIter: number,
  tol: number,
): Optimised {
  const n = w.n
  const s = k - 2
  const m = 2 * k - 3
  const deg = new Int32Array(s)
  const nb = new Int32Array(3 * s)
  for (let e = 0; e < m; e++) {
    const a = edges[2 * e] as number
    const b = edges[2 * e + 1] as number
    if (a >= n) {
      const j = a - n
      nb[3 * j + (deg[j] as number)] = b
      deg[j] = (deg[j] as number) + 1
    }
    if (b >= n) {
      const j = b - n
      nb[3 * j + (deg[j] as number)] = a
      deg[j] = (deg[j] as number) + 1
    }
  }

  // Breadth-first order over the Steiner sub-tree (it is connected).
  const order = new Int32Array(s)
  const parent = new Int32Array(s).fill(-1)
  const seen = new Uint8Array(s)
  order[0] = 0
  seen[0] = 1
  let head = 0
  let tail = 1
  while (head < tail) {
    const j = order[head++] as number
    for (let t = 0; t < 3; t++) {
      const q = nb[3 * j + t] as number
      if (q >= n) {
        const jj = q - n
        if (!seen[jj]) {
          seen[jj] = 1
          parent[jj] = j
          order[tail++] = jj
        }
      }
    }
  }

  const diag = new Float64Array(s)
  const bx = new Float64Array(s)
  const by = new Float64Array(s)
  const wp = new Float64Array(s)
  const nx = new Float64Array(s)
  const ny = new Float64Array(s)
  let converged = false

  for (let round = 0; round < 4; round++) {
    converged = false
    for (let iter = 0; iter < maxIter; iter++) {
      for (let j = 0; j < s; j++) {
        const xj = xy[2 * j] as number
        const yj = xy[2 * j + 1] as number
        let a = 0
        let sx = 0
        let sy = 0
        for (let t = 0; t < 3; t++) {
          const q = nb[3 * j + t] as number
          let qx: number
          let qy: number
          if (q < n) {
            qx = w.px[q] as number
            qy = w.py[q] as number
          } else {
            qx = xy[2 * (q - n)] as number
            qy = xy[2 * (q - n) + 1] as number
          }
          const dx = xj - qx
          const dy = yj - qy
          let d = Math.sqrt(dx * dx + dy * dy)
          if (d < EPS) d = EPS
          const wt = 1 / d
          a += wt
          if (q < n) {
            sx += wt * qx
            sy += wt * qy
          } else if (parent[j] === q - n) {
            wp[j] = wt
          }
        }
        diag[j] = a
        bx[j] = sx
        by[j] = sy
      }
      // Eliminate leaves of the Steiner tree into their parents.
      for (let i = s - 1; i >= 1; i--) {
        const c = order[i] as number
        const p = parent[c] as number
        const f = (wp[c] as number) / (diag[c] as number)
        diag[p] = (diag[p] as number) - (wp[c] as number) * f
        bx[p] = (bx[p] as number) + f * (bx[c] as number)
        by[p] = (by[p] as number) + f * (by[c] as number)
      }
      const r = order[0] as number
      nx[r] = (bx[r] as number) / (diag[r] as number)
      ny[r] = (by[r] as number) / (diag[r] as number)
      for (let i = 1; i < s; i++) {
        const c = order[i] as number
        const p = parent[c] as number
        nx[c] =
          ((bx[c] as number) + (wp[c] as number) * (nx[p] as number)) /
          (diag[c] as number)
        ny[c] =
          ((by[c] as number) + (wp[c] as number) * (ny[p] as number)) /
          (diag[c] as number)
      }
      let move = 0
      for (let j = 0; j < s; j++) {
        const dx = (nx[j] as number) - (xy[2 * j] as number)
        const dy = (ny[j] as number) - (xy[2 * j + 1] as number)
        const mv = Math.abs(dx) + Math.abs(dy)
        if (mv > move) move = mv
        xy[2 * j] = nx[j] as number
        xy[2 * j + 1] = ny[j] as number
      }
      if (move < tol) {
        converged = true
        break
      }
    }
    // A Steiner point resting on a terminal can stick there even when the
    // optimum is elsewhere. Push it off if the other two edges pull harder
    // than the zero-length edge can resist (|sum of unit vectors| > 1).
    if (!nudgeStuckPoints(w, s, nb, xy)) break
  }

  let length = 0
  for (let e = 0; e < m; e++) {
    length += edgeLen(w, edges[2 * e] as number, edges[2 * e + 1] as number, xy)
  }
  return {length, converged}
}

function coord(w: Work, id: number, xy: Float64Array): [number, number] {
  if (id < w.n) return [w.px[id] as number, w.py[id] as number]
  const j = id - w.n
  return [xy[2 * j] as number, xy[2 * j + 1] as number]
}

function edgeLen(w: Work, a: number, b: number, xy: Float64Array): number {
  const [ax, ay] = coord(w, a, xy)
  const [bx, by] = coord(w, b, xy)
  const dx = ax - bx
  const dy = ay - by
  return Math.sqrt(dx * dx + dy * dy)
}

function nudgeStuckPoints(
  w: Work,
  s: number,
  nb: Int32Array,
  xy: Float64Array,
): boolean {
  let nudged = false
  for (let j = 0; j < s; j++) {
    const xj = xy[2 * j] as number
    const yj = xy[2 * j + 1] as number
    for (let t = 0; t < 3; t++) {
      const q = nb[3 * j + t] as number
      if (q >= w.n) continue
      const [qx, qy] = coord(w, q, xy)
      if (Math.abs(qx - xj) + Math.abs(qy - yj) > 1e-5) continue
      let fx = 0
      let fy = 0
      for (let u = 0; u < 3; u++) {
        if (u === t) continue
        const r = nb[3 * j + u] as number
        const [rx, ry] = coord(w, r, xy)
        const d = Math.sqrt((rx - xj) ** 2 + (ry - yj) ** 2)
        if (d < EPS) continue
        fx += (rx - xj) / d
        fy += (ry - yj) / d
      }
      const f = Math.sqrt(fx * fx + fy * fy)
      if (f > 1 + 1e-9) {
        xy[2 * j] = xj + (fx / f) * 1e-3
        xy[2 * j + 1] = yj + (fy / f) * 1e-3
        nudged = true
      }
    }
  }
  return nudged
}

/** Farthest-first insertion order: spreads early terminals for better pruning. */
function insertionOrder(points: readonly Vec[]): number[] {
  const n = points.length
  let cx = 0
  let cy = 0
  for (const p of points) {
    cx += p.x / n
    cy += p.y / n
  }
  let first = 0
  let best = -1
  for (let i = 0; i < n; i++) {
    const d = dist(points[i] as Vec, {x: cx, y: cy})
    if (d > best) {
      best = d
      first = i
    }
  }
  const order = [first]
  const minD = points.map(p => dist(p, points[first] as Vec))
  while (order.length < n) {
    let pick = -1
    let far = -1
    for (let i = 0; i < n; i++) {
      if (order.includes(i)) continue
      const d = minD[i] as number
      if (d > far) {
        far = d
        pick = i
      }
    }
    order.push(pick)
    for (let i = 0; i < n; i++) {
      const d = dist(points[i] as Vec, points[pick] as Vec)
      if (d < (minD[i] as number)) minD[i] = d
    }
  }
  return order
}

type Partial = {
  edges: Int32Array
  xy: Float64Array
  length: number
  ok: boolean
}

function children(w: Work, k: number, parent: Partial): Partial[] {
  // Insert terminal k (0-based, so the (k+1)th terminal) into every edge.
  const m = 2 * k - 3
  const out: Partial[] = []
  const sNew = w.n + (k - 2)
  for (let e = 0; e < m; e++) {
    const a = parent.edges[2 * e] as number
    const b = parent.edges[2 * e + 1] as number
    const edges = new Int32Array(2 * (m + 2))
    edges.set(parent.edges.subarray(0, 2 * m))
    edges[2 * e] = a
    edges[2 * e + 1] = sNew
    edges[2 * m] = sNew
    edges[2 * m + 1] = b
    edges[2 * m + 2] = sNew
    edges[2 * m + 3] = k
    const xy = new Float64Array(2 * (k - 1))
    xy.set(parent.xy.subarray(0, 2 * (k - 2)))
    const [ax, ay] = coord(w, a, parent.xy)
    const [bx2, by2] = coord(w, b, parent.xy)
    xy[2 * (k - 2)] = (ax + bx2 + (w.px[k] as number)) / 3
    xy[2 * (k - 2) + 1] = (ay + by2 + (w.py[k] as number)) / 3
    const res = optimise(w, k + 1, edges, xy, 400, 1e-9)
    out.push({edges, xy, length: res.length, ok: res.converged})
  }
  out.sort((p, q) => p.length - q.length)
  return out
}

function makeWork(points: readonly Vec[], order: readonly number[]): Work {
  const n = points.length
  const px = new Float64Array(n)
  const py = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const p = points[order[i] as number] as Vec
    px[i] = p.x
    py[i] = p.y
  }
  return {n, px, py}
}

function root(w: Work): Partial {
  const edges = new Int32Array([0, w.n, 1, w.n, 2, w.n])
  const xy = new Float64Array([
    ((w.px[0] as number) + (w.px[1] as number) + (w.px[2] as number)) / 3,
    ((w.py[0] as number) + (w.py[1] as number) + (w.py[2] as number)) / 3,
  ])
  const res = optimise(w, 3, edges, xy, 400, 1e-9)
  return {edges, xy, length: res.length, ok: res.converged}
}

/** Exact Euclidean Steiner minimal tree (within the node budget). */
export function steinerTree(
  terminals: readonly Vec[],
  opts: SolveOptions = {},
): SteinerTree {
  const n = terminals.length
  if (n <= 1) {
    return {
      length: 0,
      points: [...terminals],
      edges: [],
      exact: true,
      visited: 0,
    }
  }
  if (n === 2) {
    return {
      length: dist(terminals[0] as Vec, terminals[1] as Vec),
      points: [...terminals],
      edges: [[0, 1]],
      exact: true,
      visited: 0,
    }
  }
  const maxNodes = opts.maxNodes ?? 400_000
  const order = insertionOrder(terminals)
  const w = makeWork(terminals, order)
  let best: Partial | undefined
  let ub = Number.POSITIVE_INFINITY
  let visited = 1
  let exact = true

  const start = root(w)
  if (n === 3) {
    best = start
  } else {
    const stack: {k: number; node: Partial}[] = [{k: 3, node: start}]
    // Depth-first; children are pushed worst-first so the best is explored next.
    while (stack.length > 0) {
      const top = stack.pop() as {k: number; node: Partial}
      const {k, node} = top
      if (prunable(node, ub)) continue
      if (visited > maxNodes) {
        exact = false
        break
      }
      const kids = children(w, k, node)
      visited += kids.length
      if (k + 1 === n) {
        // Complete trees. Re-run any that stopped early and might still win.
        for (const kid of kids) {
          if (!kid.ok && kid.length < ub * 1.02) {
            const res = optimise(w, n, kid.edges, kid.xy, 20_000, 1e-11)
            kid.length = res.length
            kid.ok = res.converged
          }
          if (kid.length < ub) {
            ub = kid.length
            best = kid
          }
        }
        continue
      }
      for (let i = kids.length - 1; i >= 0; i--) {
        const kid = kids[i] as Partial
        if (!prunable(kid, ub)) stack.push({k: k + 1, node: kid})
      }
    }
  }
  if (!best) throw Error('steinerTree: no solution found')

  // Polish the winner with a long, tight run.
  const xy = Float64Array.from(best.xy)
  optimise(w, n, best.edges, xy, 20_000, 1e-12)
  return finish(terminals, order, w, best.edges, xy, exact, visited)
}

/** Lower-bound test with a small slack for iteration error. */
function prunable(node: Partial, ub: number): boolean {
  if (!Number.isFinite(ub)) return false
  const slack = node.ok ? 1e-9 * ub : 0.02 * ub
  return node.length - slack >= ub
}

/** Brute force over every full topology. Only for tests (n <= 7). */
export function steinerBruteForce(terminals: readonly Vec[]): number {
  const n = terminals.length
  if (n < 3) return steinerTree(terminals).length
  const order = insertionOrder(terminals)
  const w = makeWork(terminals, order)
  let best = Number.POSITIVE_INFINITY
  const walk = (k: number, node: Partial): void => {
    if (k === n) {
      const xy = Float64Array.from(node.xy)
      const res = optimise(w, n, node.edges, xy, 3000, 1e-10)
      if (res.length < best) best = res.length
      return
    }
    for (const kid of children(w, k, node)) walk(k + 1, kid)
  }
  walk(3, root(w))
  return best
}

/** Map back to input order, merge zero-length edges, compact Steiner points. */
function finish(
  terminals: readonly Vec[],
  order: readonly number[],
  w: Work,
  edgesIn: Int32Array,
  xy: Float64Array,
  exact: boolean,
  visited: number,
): SteinerTree {
  const n = w.n
  const s = n - 2
  // ids: ordered terminal i -> input index order[i]; Steiner j -> n + j.
  const pos: Vec[] = []
  for (let i = 0; i < n; i++) pos.push(terminals[i] as Vec)
  for (let j = 0; j < s; j++) {
    pos.push({x: xy[2 * j] as number, y: xy[2 * j + 1] as number})
  }
  let edges: [number, number][] = []
  for (let e = 0; e < 2 * n - 3; e++) {
    const a = edgesIn[2 * e] as number
    const b = edgesIn[2 * e + 1] as number
    edges.push([
      a < n ? (order[a] as number) : a,
      b < n ? (order[b] as number) : b,
    ])
  }
  // Merge Steiner points that sit on a neighbour (degenerate topologies).
  const alias = new Map<number, number>()
  const find = (id: number): number => {
    let cur = id
    while (alias.has(cur)) cur = alias.get(cur) as number
    return cur
  }
  let changed = true
  while (changed) {
    changed = false
    for (const [a0, b0] of edges) {
      const a = find(a0)
      const b = find(b0)
      if (a === b) continue
      if (dist(pos[a] as Vec, pos[b] as Vec) > 1e-6) continue
      if (a >= n) alias.set(a, b)
      else if (b >= n) alias.set(b, a)
      else continue
      changed = true
    }
  }
  edges = edges
    .map(([a, b]) => [find(a), find(b)] as [number, number])
    .filter(([a, b]) => a !== b)
  const used = [...new Set(edges.flat())]
    .filter(id => id >= n)
    .sort((p, q) => p - q)
  const remap = new Map<number, number>()
  used.forEach((id, i) => {
    remap.set(id, n + i)
  })
  const points: Vec[] = [...terminals]
  for (const id of used) points.push(pos[id] as Vec)
  const out = edges.map(
    ([a, b]) =>
      [
        a < n ? a : (remap.get(a) as number),
        b < n ? b : (remap.get(b) as number),
      ] as [number, number],
  )
  let length = 0
  for (const [a, b] of out) length += dist(points[a] as Vec, points[b] as Vec)
  return {length, points, edges: out, exact, visited}
}

/**
 * Length a strong but short-sighted player reaches: start at `first`, then
 * repeatedly join whichever remaining terminal, branching from whichever
 * tendril, adds the least length right now. Used to make sure harder dishes
 * cannot be solved perfectly by greed alone.
 */
export function greedyLength(terminals: readonly Vec[], first: number): number {
  const n = terminals.length
  if (n < 3) return steinerTree(terminals).length
  // Second terminal: the nearest one.
  let second = -1
  for (let i = 0; i < n; i++) {
    if (i === first) continue
    if (
      second < 0 ||
      dist(terminals[i] as Vec, terminals[first] as Vec) <
        dist(terminals[second] as Vec, terminals[first] as Vec)
    ) {
      second = i
    }
  }
  const base = [first, second]
  let chosen = base
  let bestLen = Number.POSITIVE_INFINITY
  let bestNode: Partial | undefined
  // Third terminal: whichever gives the shortest three-point tree.
  for (let c = 0; c < n; c++) {
    if (base.includes(c)) continue
    const order = [
      ...base,
      c,
      ...range(n).filter(i => i !== c && !base.includes(i)),
    ]
    const w = makeWork(terminals, order)
    const r = root(w)
    if (r.length < bestLen) {
      bestLen = r.length
      bestNode = r
      chosen = [...base, c]
    }
  }
  let node = bestNode as Partial
  while (chosen.length < n) {
    let pickLen = Number.POSITIVE_INFINITY
    let pickNode: Partial | undefined
    let pick = -1
    for (let c = 0; c < n; c++) {
      if (chosen.includes(c)) continue
      const order = [
        ...chosen,
        c,
        ...range(n).filter(i => i !== c && !chosen.includes(i)),
      ]
      const w = makeWork(terminals, order)
      const kids = children(w, chosen.length, node)
      const kid = kids[0] as Partial
      if (kid.length < pickLen) {
        pickLen = kid.length
        pickNode = kid
        pick = c
      }
    }
    chosen = [...chosen, pick]
    node = pickNode as Partial
  }
  return node.length
}

function range(n: number): number[] {
  return Array.from({length: n}, (_, i) => i)
}

/** Minimum spanning tree over the terminals (Prim, O(n^2)). */
export function minimumSpanningTree(points: readonly Vec[]): {
  length: number
  edges: [number, number][]
} {
  const n = points.length
  if (n < 2) return {length: 0, edges: []}
  const inTree = new Uint8Array(n)
  const best = new Float64Array(n).fill(Number.POSITIVE_INFINITY)
  const from = new Int32Array(n).fill(-1)
  best[0] = 0
  let length = 0
  const edges: [number, number][] = []
  for (let it = 0; it < n; it++) {
    let u = -1
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && (u === -1 || (best[i] as number) < (best[u] as number)))
        u = i
    }
    inTree[u] = 1
    if ((from[u] as number) >= 0) {
      edges.push([from[u] as number, u])
      length += best[u] as number
    }
    for (let i = 0; i < n; i++) {
      if (inTree[i]) continue
      const d = dist(points[u] as Vec, points[i] as Vec)
      if (d < (best[i] as number)) {
        best[i] = d
        from[i] = u
      }
    }
  }
  return {length, edges}
}
