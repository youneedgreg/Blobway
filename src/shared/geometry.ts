/** Plane geometry used by the game, the solver and the server checks. */

export type Vec = {x: number; y: number}

export function vec(x: number, y: number): Vec {
  return {x, y}
}

/** Euclidean distance. Uses sqrt only, so results match across JS engines. */
export function dist(a: Vec, b: Vec): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

export function lerp(a: Vec, b: Vec, t: number): Vec {
  return {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t}
}

/** Closest point on segment ab to p, with its parameter t in [0, 1]. */
export function closestOnSegment(
  p: Vec,
  a: Vec,
  b: Vec,
): {point: Vec; t: number; d: number} {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const len2 = abx * abx + aby * aby
  let t = 0
  if (len2 > 0) t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const point = {x: a.x + abx * t, y: a.y + aby * t}
  return {point, t, d: dist(p, point)}
}

/** Distance from p to segment ab. */
export function segmentDistance(p: Vec, a: Vec, b: Vec): number {
  return closestOnSegment(p, a, b).d
}

/** True when segment ab passes within r of centre c. */
export function segmentHitsCircle(a: Vec, b: Vec, c: Vec, r: number): boolean {
  return segmentDistance(c, a, b) < r
}

/** Interior angle at p between rays p->a and p->b, in radians [0, pi]. */
export function angleAt(p: Vec, a: Vec, b: Vec): number {
  const ax = a.x - p.x
  const ay = a.y - p.y
  const bx = b.x - p.x
  const by = b.y - p.y
  const la = Math.sqrt(ax * ax + ay * ay)
  const lb = Math.sqrt(bx * bx + by * by)
  if (la === 0 || lb === 0) return Math.PI
  let c = (ax * bx + ay * by) / (la * lb)
  if (c > 1) c = 1
  else if (c < -1) c = -1
  return Math.acos(c)
}

/** Round to a fixed number of decimals (storage and wire format). */
export function round(n: number, decimals = 2): number {
  const f = 10 ** decimals
  return Math.round(n * f) / f
}

export function isFiniteVec(p: unknown): p is Vec {
  if (typeof p !== 'object' || p === null) return false
  const {x, y} = p as {x: unknown; y: unknown}
  return (
    typeof x === 'number' &&
    typeof y === 'number' &&
    Number.isFinite(x) &&
    Number.isFinite(y)
  )
}
