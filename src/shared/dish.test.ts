import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  DISH_RADIUS,
  dailyDish,
  dayNumber,
  LAB_NOTES,
  labNote,
  OAT_SPACING,
  practiceDish,
  WEEK,
  weekday,
} from './dish.ts'
import {dist, segmentDistance, type Vec} from './geometry.ts'
import {SALT_MARGIN} from './network.ts'

const DATES = Array.from({length: 21}, (_, i) =>
  new Date(Date.parse('2026-11-25T00:00:00Z') + i * 86_400_000)
    .toISOString()
    .slice(0, 10),
)

test('same date and secret give the same dish; another secret gives another', () => {
  const a = dailyDish('2026-12-05', 'alpha').dish
  const b = dailyDish('2026-12-05', 'alpha').dish
  const c = dailyDish('2026-12-05', 'beta').dish
  assert.deepEqual(a, b)
  assert.notDeepEqual(a.oats, c.oats)
})

test('dish numbers count from the epoch', () => {
  assert.equal(dayNumber('2026-11-25'), 1)
  assert.equal(dayNumber('2026-12-09'), 15)
})

test('daily lab notes rotate through fourteen sourced entries', () => {
  assert.equal(LAB_NOTES.length, 14)
  assert.equal(labNote(1).source, 'Nakagaki et al., Nature 407 (2000)')
  assert.equal(labNote(15).source, labNote(1).source)
  for (const note of LAB_NOTES) {
    assert.match(note.url, /^https:\/\/doi\.org\//)
    assert.ok(note.text.length > 20)
  }
})

test('three weeks of dishes follow the weekly plan and stay valid', () => {
  for (const date of DATES) {
    const {dish, tree, greedy} = dailyDish(date, 'secret-1')
    const plan = WEEK[weekday(date)]
    assert.ok(plan)
    assert.equal(dish.oats.length, plan.oats, date)
    assert.equal(dish.salt.length, plan.salt, date)
    assert.ok(dish.spore >= 0 && dish.spore < dish.oats.length)
    // Oats spaced for thumbs and inside the dish.
    dish.oats.forEach((o, i) => {
      assert.ok(Math.sqrt(o.x * o.x + o.y * o.y) < DISH_RADIUS - 5)
      dish.oats.forEach((p, j) => {
        if (i < j)
          assert.ok(dist(o, p) >= OAT_SPACING - 0.02, `${date} spacing`)
      })
    })
    // Salt never touches the perfect network, so perfect is always reachable.
    for (const s of dish.salt) {
      for (const [a, b] of tree.edges) {
        const d = segmentDistance(
          s,
          tree.points[a] as Vec,
          tree.points[b] as Vec,
        )
        assert.ok(
          d >= s.r + SALT_MARGIN,
          `${date}: salt too close to the perfect network`,
        )
      }
    }
    assert.ok(dish.perfect <= dish.straight)
    assert.ok(
      greedy >= tree.length - 1e-6,
      'greedy never beats the exact solver',
    )
    // postData is limited to 2 KB.
    assert.ok(
      JSON.stringify(dish).length < 1500,
      `${date}: ${JSON.stringify(dish).length} bytes`,
    )
  }
})

test('most days meet their difficulty targets (gain and greedy trap)', () => {
  let met = 0
  for (const date of DATES) {
    const {dish, tree, greedy} = dailyDish(date, 'secret-1')
    const plan = WEEK[weekday(date)]
    if (!plan) continue
    const gain = 1 - dish.perfect / dish.straight
    const trap = greedy / tree.length - 1
    if (gain >= plan.minGain && trap >= plan.trap) met++
  }
  assert.ok(
    met >= DATES.length - 2,
    `only ${met} of ${DATES.length} days met their targets`,
  )
})

test('practice dishes build', () => {
  const p = practiceDish('abc', 6)
  assert.equal(p.dish.oats.length, 6)
  assert.equal(p.dish.number, 0)
})

test('real-map days: Tokyo-area cities fit the dish, spaced for thumbs, labelled', async () => {
  const {MAPS, mapDish, mapProblems, projectPlaces} = await import('./maps.ts')
  const tokyo = MAPS.tokyo
  assert.ok(tokyo)
  for (const m of Object.values(MAPS))
    assert.deepEqual(mapProblems(m), [], m.id)
  const pts = projectPlaces(tokyo.places)
  // Distances keep their proportions: Tokyo-Yokohama is shorter than Tokyo-Narita.
  const d = (a: number, b: number) => dist(pts[a] as Vec, pts[b] as Vec)
  assert.ok(d(0, 1) < d(0, 6))
  // North is up: Saitama is above Yokohama on screen.
  assert.ok((pts[2] as Vec).y < (pts[1] as Vec).y)
  const {dish, tree} = mapDish(tokyo, '2026-12-10', 16)
  assert.equal(dish.labels?.[0], 'Tokyo')
  assert.equal(dish.spore, 0)
  assert.ok(tree.length < dish.straight)
  assert.ok(JSON.stringify(dish).length < 2000)
})
