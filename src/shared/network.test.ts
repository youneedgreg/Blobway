import assert from 'node:assert/strict'
import {test} from 'node:test'
import {dailyDish, finishDish} from './dish.ts'
import {dist, segmentDistance, type Vec} from './geometry.ts'
import {
  checkNet,
  connectedOats,
  cut,
  encodeNet,
  grow,
  hitSlime,
  isComplete,
  netLength,
  newNet,
  pruneBuds,
  SALT_MARGIN,
  settle,
} from './network.ts'
import {medalFor} from './score.ts'
import type {Dish, Net} from './types.ts'

function triangleDish(): Dish {
  // Equilateral triangle, side 30 mm: perfect = 30 * sqrt(3).
  const r = 30 / Math.sqrt(3)
  const oats = [0, 1, 2].map(i => ({
    x: r * Math.cos((2 * Math.PI * i) / 3 + 0.3),
    y: r * Math.sin((2 * Math.PI * i) / 3 + 0.3),
  }))
  return finishDish({
    id: 't',
    date: '2026-12-01',
    number: 1,
    title: 't',
    style: 'custom',
    radius: 45,
    spore: 0,
    oats,
    salt: [],
  }).dish
}

function mustGrow(
  net: Net,
  dish: Dish,
  ...args: Parameters<typeof grow> extends [Net, Dish, ...infer R] ? R : never
): Net {
  const r = grow(net, dish, ...args)
  assert.ok(r.ok, r.ok ? '' : `grow failed: ${r.reason}`)
  return r.net
}

test('growing to an oat adds a straight tendril', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(net, dish, {kind: 'node', node: 0}, {kind: 'oat', oat: 1})
  assert.equal(net.edges.length, 1)
  assert.ok(Math.abs(netLength(net) - 30) < 1e-9)
})

test('branching from mid-tendril contracts to the Fermat point (sqrt 3 saving)', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(net, dish, {kind: 'node', node: 0}, {kind: 'oat', oat: 1})
  net = mustGrow(
    net,
    dish,
    {kind: 'edge', edge: 0, t: 0.5},
    {kind: 'oat', oat: 2},
  )
  const before = netLength(net)
  settle(net, dish)
  const after = netLength(net)
  assert.ok(after < before)
  assert.ok(Math.abs(after - 30 * Math.sqrt(3)) < 1e-4, `${after}`)
  assert.ok(isComplete(net, dish))
  assert.equal(medalFor(after, dish.perfect), 'perfect')
})

test('growing to an oat already in the slime is refused (no loops)', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(net, dish, {kind: 'node', node: 0}, {kind: 'oat', oat: 1})
  const r = grow(net, dish, {kind: 'node', node: 1}, {kind: 'oat', oat: 0})
  assert.equal(r.ok, false)
  assert.equal(r.ok ? '' : r.reason, 'loop')
})

test('cutting a tendril withers everything beyond it', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(net, dish, {kind: 'node', node: 0}, {kind: 'oat', oat: 1})
  net = mustGrow(net, dish, {kind: 'node', node: 1}, {kind: 'oat', oat: 2})
  const edgeTo2 = net.edges.findIndex(([a, b]) =>
    [a, b].some(i => net.nodes[i]?.oat === 2),
  )
  const res = cut(net, dish, edgeTo2)
  assert.deepEqual([...connectedOats(res.net)].sort(), [0, 1])
  assert.ok(res.withered.length >= 1)
})

test('cut leaves a two-way junction that straightens back into one tendril', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(net, dish, {kind: 'node', node: 0}, {kind: 'oat', oat: 1})
  net = mustGrow(
    net,
    dish,
    {kind: 'edge', edge: 0, t: 0.5},
    {kind: 'oat', oat: 2},
  )
  const branch = net.edges.findIndex(([a, b]) =>
    [a, b].some(i => net.nodes[i]?.oat === 2),
  )
  const res = cut(net, dish, branch)
  assert.equal(res.net.nodes.length, 2, 'junction removed')
  assert.ok(Math.abs(netLength(res.net) - 30) < 1e-6)
})

test('buds on bare agar stay until set, then are pruned', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(
    net,
    dish,
    {kind: 'node', node: 0},
    {kind: 'point', p: {x: 0, y: -20}},
  )
  assert.equal(net.nodes.length, 2)
  settle(net, dish)
  assert.equal(net.nodes.length, 2, 'bud does not wither on contraction')
  const pruned = pruneBuds(net, dish)
  assert.equal(pruned.nodes.length, 1)
})

test('hit-testing picks the closer of node and tendril (node wins near-ties)', () => {
  const dish = triangleDish()
  let net = newNet(dish)
  net = mustGrow(net, dish, {kind: 'node', node: 0}, {kind: 'oat', oat: 1})
  const a = net.nodes[0] as Vec
  const b = net.nodes[1] as Vec
  assert.deepEqual(hitSlime(net, {x: a.x + 0.5, y: a.y}, 3), {
    kind: 'node',
    node: 0,
  })
  const mid = {x: (a.x + b.x) / 2 + 1, y: (a.y + b.y) / 2}
  const h = hitSlime(net, mid, 3)
  assert.equal(h?.kind, 'edge')
  assert.equal(hitSlime(net, {x: 40, y: 40}, 3), undefined)
  // On a short tendril with a large reach, a tap on its middle is the tendril.
  const shortMid = {x: a.x + (b.x - a.x) * 0.15, y: a.y + (b.y - a.y) * 0.15}
  assert.equal(hitSlime(net, shortMid, 6)?.kind, 'edge')
})

/** Build the perfect topology as a player would end up with it. */
function perfectNet(
  dish: Dish,
  tree: ReturnType<typeof dailyDish>['tree'],
  jitter: number,
): Net {
  const n = dish.oats.length
  // Re-index so the spore is node 0.
  const order: number[] = [
    dish.spore,
    ...tree.points.map((_, i) => i).filter(i => i !== dish.spore),
  ]
  const idx = new Map(order.map((p, i) => [p, i]))
  const nodes = order.map(p => {
    const pt = tree.points[p] as Vec
    return p < n
      ? {x: pt.x, y: pt.y, oat: p}
      : {
          x: pt.x + jitter * Math.sin(p * 7),
          y: pt.y + jitter * Math.cos(p * 3),
          oat: -1,
        }
  })
  const edges = tree.edges.map(
    ([a, b]) => [idx.get(a), idx.get(b)] as [number, number],
  )
  return {nodes, edges}
}

test('the perfect topology, disturbed, contracts back to the perfect length (incl. salt days)', () => {
  const dates = [
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-12-07',
  ]
  for (const date of dates) {
    const {dish, tree} = dailyDish(date, 'test-secret')
    const net = perfectNet(dish, tree, 0.8)
    // Disturbed junctions may sit in salt; only start from a legal state.
    const legal = net.edges.every(([a, b]) =>
      dish.salt.every(
        s =>
          segmentDistance(s, net.nodes[a] as Vec, net.nodes[b] as Vec) >=
          s.r + SALT_MARGIN,
      ),
    )
    const start = legal ? net : perfectNet(dish, tree, 0)
    settle(start, dish)
    const len = netLength(start)
    assert.ok(
      Math.abs(len - tree.length) < 0.01,
      `${date}: ${len} vs ${tree.length}`,
    )
    const check = checkNet(encodeNet(start), dish)
    assert.ok(check.ok, check.ok ? '' : check.error)
    assert.equal(
      medalFor(check.ok ? check.length : 0, dish.perfect),
      'perfect',
      date,
    )
  }
})

test('a greedy player completes every weekday dish and never beats perfect', () => {
  const dates = [
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
  ]
  for (const date of dates) {
    const {dish} = dailyDish(date, 'test-secret')
    let net = newNet(dish)
    for (let step = 0; step < 40 && !isComplete(net, dish); step++) {
      const have = connectedOats(net)
      let best: Net | undefined
      let bestLen = Number.POSITIVE_INFINITY
      dish.oats.forEach((_, oat) => {
        if (have.has(oat)) return
        const sources = [
          ...net.nodes.map((_, i) => ({kind: 'node' as const, node: i})),
          ...net.edges.flatMap((_, e) =>
            [0.25, 0.5, 0.75].map(t => ({kind: 'edge' as const, edge: e, t})),
          ),
        ]
        for (const from of sources) {
          const r = grow(net, dish, from, {kind: 'oat', oat})
          if (!r.ok) continue
          settle(r.net, dish)
          const len = netLength(r.net)
          if (len < bestLen) {
            bestLen = len
            best = r.net
          }
        }
      })
      if (!best) break
      net = best
    }
    assert.ok(isComplete(net, dish), `${date}: greedy player got stuck`)
    const check = checkNet(encodeNet(net), dish)
    assert.ok(check.ok, check.ok ? '' : check.error)
    if (check.ok)
      assert.ok(
        check.length >= dish.perfect - 0.02,
        `${date}: ${check.length} < ${dish.perfect}`,
      )
  }
})

test('server check rejects broken or dishonest networks', () => {
  const {dish, tree} = dailyDish('2026-12-03', 'test-secret')
  const good = encodeNet(settle(perfectNet(dish, tree, 0), dish))
  assert.ok(checkNet(good, dish).ok)
  const clone = () => JSON.parse(JSON.stringify(good)) as typeof good
  const cases: [string, unknown][] = [
    ['null', null],
    [
      'missing oat',
      (() => {
        const c = clone()
        const i = c.n.findIndex(x => x[2] === dish.oats.length - 1)
        c.n[i] = [0, 0, -1]
        return c
      })(),
    ],
    [
      'spore not first',
      (() => {
        const c = clone()
        const a = c.n[0]
        const b = c.n[1]
        if (a && b) {
          c.n[0] = b
          c.n[1] = a
        }
        return c
      })(),
    ],
    [
      'extra edge',
      (() => {
        const c = clone()
        c.e.push([0, 1])
        return c
      })(),
    ],
    [
      'self loop',
      (() => {
        const c = clone()
        c.e[0] = [1, 1]
        return c
      })(),
    ],
    [
      'NaN junction',
      (() => {
        const c = clone()
        const j = c.n.findIndex(x => x[2] === -1)
        if (j >= 0) c.n[j] = [Number.NaN, 0, -1]
        else c.n.push([Number.NaN, 0, -1])
        return c
      })(),
    ],
    [
      'junction outside dish',
      (() => {
        const c = clone()
        const j = c.n.findIndex(x => x[2] === -1)
        if (j >= 0) c.n[j] = [60, 0, -1]
        return c
      })(),
    ],
    [
      'oat index out of range',
      (() => {
        const c = clone()
        c.n.push([0, 0, 99])
        c.e.push([0, c.n.length - 1])
        return c
      })(),
    ],
  ]
  for (const [name, raw] of cases) {
    assert.equal(checkNet(raw, dish).ok, false, name)
  }
  // Oat positions on the wire are ignored: moving oats cannot shorten the network.
  const liar = clone()
  for (const node of liar.n)
    if (node[2] >= 0) {
      node[0] = 0
      node[1] = 0
    }
  const res = checkNet(liar, dish)
  assert.ok(
    res.ok &&
      Math.abs(res.length - (checkNet(good, dish) as {length: number}).length) <
        1e-9,
  )
})

test('a tendril through salt is refused when growing and when checking', () => {
  const dish: Dish = {
    ...triangleDish(),
    salt: [{x: 0, y: 0, r: 3}],
  }
  // Put the salt on the straight line between oat 0 and the mirror point.
  const a = dish.oats[0] as Vec
  const b = {x: -a.x, y: -a.y}
  const r = grow(
    newNet(dish),
    dish,
    {kind: 'node', node: 0},
    {kind: 'point', p: b},
  )
  assert.equal(r.ok, false)
  assert.equal(r.ok ? '' : r.reason, 'salt')
  const fake = {
    n: [
      [a.x, a.y, 0],
      [b.x, b.y, -1],
      [0, 0, 1],
      [0, 0, 2],
    ],
    e: [
      [0, 1],
      [1, 2],
      [1, 3],
    ],
  }
  const res = checkNet(fake, dish)
  assert.equal(res.ok, false)
  assert.ok(dist(a, b) > 0)
})
