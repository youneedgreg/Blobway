import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Vec} from './geometry.ts'
import {
  checkMakerInput,
  MAKER,
  type MakerInput,
  makeCustomDish,
  parseMakerInput,
} from './maker.ts'
import {minimumSpanningTree} from './steiner.ts'

const ring = (n: number, r: number): Vec[] =>
  Array.from({length: n}, (_, i) => ({
    x: Math.round(r * Math.cos((2 * Math.PI * i) / n) * 100) / 100,
    y: Math.round(r * Math.sin((2 * Math.PI * i) / n) * 100) / 100,
  }))

const base = (): MakerInput => ({
  oats: ring(5, 25),
  salt: [],
  title: 'Five round',
})
const codes = (input: MakerInput) =>
  checkMakerInput(input).issues.map(i => i.code)

test('a sensible dish passes and comes with its shortest network', () => {
  const r = checkMakerInput(base())
  assert.deepEqual(r.issues, [])
  assert.ok(r.tree && r.tree.length > 0)
})

test('oat rules: count, spacing, rim', () => {
  assert.ok(codes({...base(), oats: ring(3, 25)}).includes('few-oats'))
  assert.ok(codes({...base(), oats: ring(10, 34)}).includes('many-oats'))
  assert.ok(
    codes({...base(), oats: [...ring(4, 25), {x: 25.5, y: 1}]}).includes(
      'oat-spacing',
    ),
  )
  assert.ok(
    codes({...base(), oats: [...ring(4, 20), {x: 0, y: 40}]}).includes(
      'oat-outside',
    ),
  )
})

test('title rules: required, short, no links or markup', () => {
  for (const title of [
    '',
    ' ',
    'x'.repeat(MAKER.titleMax + 1),
    'see http://example.com',
    '<b>hi</b>',
    'r/othersub',
  ]) {
    assert.ok(
      codes({...base(), title}).includes('title'),
      JSON.stringify(title),
    )
  }
  for (const title of ['Salt maze', "Greg's trap!", 'Ring (hard) & tricky']) {
    assert.ok(!codes({...base(), title}).includes('title'), title)
  }
})

test('salt may block tempting paths but never the shortest network', () => {
  const input = base()
  const tree = checkMakerInput(input).tree
  assert.ok(tree)
  // On a regular pentagon the shortest network uses Steiner points inside the
  // ring; the straight side between two neighbouring oats is a tempting path.
  const blocking = {...(tree.points[tree.edges[0]?.[0] ?? 0] as Vec), r: 2.9}
  assert.ok(codes({...input, salt: [blocking]}).includes('salt-blocks'))
  const mst = minimumSpanningTree(input.oats)
  const ok = mst.edges
    .map(([a, b]) => ({
      x: ((input.oats[a] as Vec).x + (input.oats[b] as Vec).x) / 2,
      y: ((input.oats[a] as Vec).y + (input.oats[b] as Vec).y) / 2,
      r: 2.4,
    }))
    .find(s => !codes({...input, salt: [s]}).includes('salt-blocks'))
  assert.ok(ok, 'some straight-link midpoint is off the shortest network')
  assert.deepEqual(codes({...input, salt: [ok]}), [])
})

test('salt rules: size, count, touching oats', () => {
  assert.ok(
    codes({...base(), salt: [{x: 0, y: 0, r: 7}]}).includes('salt-size'),
  )
  assert.ok(
    codes({...base(), salt: [{x: 25, y: 0, r: 2.4}]}).includes('salt-on-oat'),
  )
  const four = [0, 1, 2, 3].map(i => ({x: -30 + i * 9, y: 38, r: 2.4}))
  assert.ok(codes({...base(), salt: four}).includes('salt-count'))
})

test('parsing rejects junk and rounds coordinates', () => {
  assert.equal(parseMakerInput(null), undefined)
  assert.equal(parseMakerInput({oats: 'x', salt: []}), undefined)
  assert.equal(
    parseMakerInput({oats: [{x: Number.NaN, y: 1}], salt: []}),
    undefined,
  )
  assert.equal(parseMakerInput({oats: [], salt: [{x: 1, y: 1}]}), undefined)
  const p = parseMakerInput({
    oats: [{x: 1.23456, y: -2.98765}],
    salt: [],
    title: '  Hello   there ',
  })
  assert.deepEqual(p, {
    oats: [{x: 1.23, y: -2.99}],
    salt: [],
    title: 'Hello there',
  })
})

test('a player-made dish: credited, centred spore, unique id, fits in post data', () => {
  const input: MakerInput = {
    oats: ring(9, 33),
    salt: [],
    title: 'x'.repeat(MAKER.titleMax),
  }
  const a = makeCustomDish(input, 'greg', '2026-12-01', '1').dish
  const b = makeCustomDish(input, 'greg', '2026-12-01', '2').dish
  assert.equal(a.by, 'greg')
  assert.equal(a.number, 0)
  assert.notEqual(a.id, b.id)
  assert.ok(JSON.stringify(a).length < 2000)
})
