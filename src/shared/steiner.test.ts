import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Vec} from './geometry.ts'
import {mulberry32} from './rng.ts'
import {minimumSpanningTree, steinerBruteForce, steinerTree} from './steiner.ts'

function polygon(n: number, side: number): Vec[] {
  const r = side / (2 * Math.sin(Math.PI / n))
  return Array.from({length: n}, (_, i) => ({
    x: r * Math.cos((2 * Math.PI * i) / n),
    y: r * Math.sin((2 * Math.PI * i) / n),
  }))
}

const close = (a: number, b: number, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`)

test('equilateral triangle: sqrt(3) per unit side', () => {
  close(steinerTree(polygon(3, 1)).length, Math.sqrt(3))
  close(steinerTree(polygon(3, 30)).length, 30 * Math.sqrt(3), 1e-5)
})

test('square: 1 + sqrt(3) per unit side', () => {
  close(steinerTree(polygon(4, 1)).length, 1 + Math.sqrt(3))
  const t = steinerTree(polygon(4, 20))
  close(t.length, 20 * (1 + Math.sqrt(3)), 1e-5)
  assert.equal(t.points.length, 6, 'two Steiner points')
  assert.equal(t.edges.length, 5)
})

test('regular hexagon, heptagon, octagon: perimeter minus one side', () => {
  close(steinerTree(polygon(6, 10)).length, 50, 1e-5)
  close(steinerTree(polygon(7, 10)).length, 60, 1e-5)
  close(steinerTree(polygon(8, 10)).length, 70, 1e-5)
})

test('obtuse triangle (angle > 120 degrees) needs no Steiner point', () => {
  const pts = [
    {x: 0, y: 0},
    {x: 10, y: 0},
    {x: 5, y: 1},
  ]
  const t = steinerTree(pts)
  close(t.length, 2 * Math.sqrt(26), 1e-6)
  assert.equal(
    t.points.length,
    3,
    'degenerate Steiner point merged into a terminal',
  )
})

test('collinear points: the segment between the ends', () => {
  const t = steinerTree([
    {x: 0, y: 0},
    {x: 3, y: 0},
    {x: 7, y: 0},
    {x: 10, y: 0},
  ])
  close(t.length, 10, 1e-6)
})

test('branch and bound matches brute force on 120 random sets of 4 to 7 points', () => {
  const rnd = mulberry32(12345)
  for (let i = 0; i < 120; i++) {
    const n = 4 + (i % 4)
    const pts = Array.from({length: n}, () => ({x: rnd() * 80, y: rnd() * 80}))
    const bb = steinerTree(pts)
    const bf = steinerBruteForce(pts)
    assert.ok(bb.exact)
    close(bb.length, bf, 1e-4)
  }
})

test('Steiner ratio bounds hold: sqrt(3)/2 * MST <= SMT <= MST', () => {
  const rnd = mulberry32(99)
  for (let i = 0; i < 200; i++) {
    const n = 3 + (i % 6)
    const pts = Array.from({length: n}, () => ({x: rnd() * 80, y: rnd() * 80}))
    const smt = steinerTree(pts).length
    const mst = minimumSpanningTree(pts).length
    assert.ok(smt <= mst + 1e-9)
    assert.ok(smt >= (Math.sqrt(3) / 2) * mst - 1e-9)
  }
})

test('returned tree is a tree over the terminals with the stated length', () => {
  const rnd = mulberry32(7)
  for (let i = 0; i < 50; i++) {
    const n = 3 + (i % 6)
    const pts = Array.from({length: n}, () => ({x: rnd() * 80, y: rnd() * 80}))
    const t = steinerTree(pts)
    assert.equal(t.edges.length, t.points.length - 1)
    const parent = t.points.map((_, j) => j)
    const find = (x: number): number => {
      while (parent[x] !== x) x = parent[x] as number
      return x
    }
    let len = 0
    for (const [a, b] of t.edges) {
      parent[find(a)] = find(b)
      const p = t.points[a] as Vec
      const q = t.points[b] as Vec
      len += Math.sqrt((p.x - q.x) ** 2 + (p.y - q.y) ** 2)
    }
    const r = find(0)
    for (let j = 0; j < t.points.length; j++) assert.equal(find(j), r)
    close(len, t.length, 1e-9)
  }
})
