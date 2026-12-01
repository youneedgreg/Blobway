import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {ResultRsp, StateRsp} from '../shared/api.ts'
import {utcDate} from '../shared/dish.ts'
import type {Vec} from '../shared/geometry.ts'
import {encodeNet, grow, isComplete, newNet, settle} from '../shared/network.ts'
import type {CompactNet, Dish, Net} from '../shared/types.ts'
import {
  COMMUNITY_MIN_SCORE,
  type Ctx,
  commentResult,
  createCustomPost,
  createDailyPost,
  createMapPracticePost,
  createStartHerePost,
  type Deps,
  dayRecap,
  getState,
  keysForTests,
  onPostDelete,
  type RedditPort,
  setNet,
  start,
} from './game.ts'
import {MemoryStore} from './store.ts'

const DAY = 86_400_000
const T0 = Date.parse('2026-12-02T09:00:00Z')

function fakeReddit() {
  const log: string[] = []
  const scores = new Map<string, number>()
  const avatarCalls = new Map<string, number>()
  let n = 0
  const port: RedditPort = {
    async ensureWiki(subredditName, content) {
      log.push(`wiki ${subredditName} ${content.split('\n')[0]}`)
    },
    async publishLive(channel, message) {
      log.push(
        `live ${channel} ${message.kind} ${message.medal} ${message.rank}`,
      )
    },
    async snoovatarUrl(username) {
      avatarCalls.set(username, (avatarCalls.get(username) ?? 0) + 1)
      return username.includes('missing')
        ? undefined
        : `https://example.test/snoovatars/${username}.png`
    },
    async submitDishPost({title, byUser}) {
      n++
      log.push(`post${byUser ? ' as player' : ''} ${title}`)
      return {id: `t3_p${n}`, url: `https://reddit.com/r/blobway/p${n}`}
    },
    async postScore(postId) {
      return scores.get(postId) ?? 0
    },
    async stickyComment(postId, _text) {
      log.push(`sticky ${postId}`)
      return `t1_s_${postId}`
    },
    async editComment(commentId, text) {
      log.push(`edit ${commentId} ${text}`)
    },
    async replyAsUser(commentId, text) {
      log.push(`reply ${commentId} ${text.split('\n')[1]}`)
    },
    async setUserFlair(_sub, username, text) {
      log.push(`flair ${username} ${text}`)
    },
    async subscribeUser() {
      log.push('subscribe')
    },
  }
  return {port, log, scores, avatarCalls}
}

function setup() {
  let now = T0
  const store = new MemoryStore(() => now)
  const r = fakeReddit()
  const deps: Deps = {store, reddit: r.port}
  const ctx = (userId: string | undefined, postId: string, at = now): Ctx => ({
    userId,
    username: userId ? `user_${userId}` : undefined,
    postId,
    subredditName: 'blobway',
    postData: undefined,
    now: at,
  })
  return {
    store,
    deps,
    log: r.log,
    scores: r.scores,
    avatarCalls: r.avatarCalls,
    ctx,
    setNow: (t: number) => (now = t),
    getNow: () => now,
  }
}

async function dishOf(deps: Deps, ctx: Ctx): Promise<Dish> {
  const s = (await getState(deps, ctx)) as StateRsp
  assert.ok('dish' in s)
  return s.dish
}

/** The perfect network, built with real grow moves then contracted. */
function perfectNet(
  dish: Dish,
  tree: {points: Vec[]; edges: [number, number][]},
): CompactNet {
  const n = dish.oats.length
  const order = [
    dish.spore,
    ...tree.points.map((_, i) => i).filter(i => i !== dish.spore),
  ]
  const idx = new Map(order.map((p, i) => [p, i]))
  const net: Net = {
    nodes: order.map(p => {
      const pt = tree.points[p] as Vec
      return {x: pt.x, y: pt.y, oat: p < n ? p : -1}
    }),
    edges: tree.edges.map(
      ([a, b]) => [idx.get(a), idx.get(b)] as [number, number],
    ),
  }
  return encodeNet(settle(net, dish))
}

/**
 * A complete but clumsy network: each oat joined straight from the slime,
 * detouring through a bud when salt is in the way (as a player would).
 */
function starNet(dish: Dish): CompactNet {
  let net = newNet(dish)
  const tryJoin = (oat: number): boolean => {
    for (let i = 0; i < net.nodes.length; i++) {
      const r = grow(net, dish, {kind: 'node', node: i}, {kind: 'oat', oat})
      if (r.ok) {
        net = r.net
        return true
      }
    }
    // Detour: drop a bud beside the oat, then grow on from the bud.
    const o = dish.oats[oat] as Vec
    for (const rad of [6, 9, 12]) {
      for (let k = 0; k < 16; k++) {
        const p = {
          x: o.x + rad * Math.cos((k * Math.PI) / 8),
          y: o.y + rad * Math.sin((k * Math.PI) / 8),
        }
        for (let i = 0; i < net.nodes.length; i++) {
          const bud = grow(
            net,
            dish,
            {kind: 'node', node: i},
            {kind: 'point', p},
          )
          if (!bud.ok) continue
          const r = grow(
            bud.net,
            dish,
            {kind: 'node', node: bud.target},
            {kind: 'oat', oat},
          )
          if (r.ok) {
            net = r.net
            return true
          }
        }
      }
    }
    return false
  }
  dish.oats.forEach((_, oat) => {
    if (oat !== dish.spore) tryJoin(oat)
  })
  assert.ok(isComplete(net, dish), 'star network should reach every oat')
  return encodeNet(net)
}

test('the daily post is created once, with its sticky results comment', async () => {
  const t = setup()
  const a = await createDailyPost(t.deps, utcDate(T0))
  const b = await createDailyPost(t.deps, utcDate(T0))
  assert.equal(a.created, true)
  assert.equal(b.created, false)
  assert.equal(a.postId, b.postId)
  assert.equal(t.log.filter(l => l.startsWith('post')).length, 1)
  assert.ok(t.log.some(l => l === `sticky ${a.postId}`))
  assert.match(
    t.log[0] ?? '',
    /^post Blobway #1 · Wed 2 Dec · /,
    'the first day posted is dish #1',
  )
  const next = await createDailyPost(t.deps, utcDate(T0 + DAY))
  const nextDish = await dishOf(t.deps, t.ctx(undefined, next.postId))
  assert.equal(nextDish.number, 2)
})

test('logged-out players can load the dish but must log in to set', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const s = (await getState(t.deps, t.ctx(undefined, postId))) as StateRsp
  assert.equal(s.me.loggedIn, false)
  assert.equal(s.today, true)
  const r = await setNet(t.deps, t.ctx(undefined, postId), {
    net: starNet(s.dish),
    moves: 3,
  })
  assert.ok('fail' in r && r.fail.status === 401 && r.fail.needLogin === true)
})

test('snoovatars are cached for seven days and missing avatars fall back', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const first = (await getState(t.deps, t.ctx('alice', postId))) as StateRsp
  const second = (await getState(t.deps, t.ctx('alice', postId))) as StateRsp
  assert.equal(
    first.me.avatarUrl,
    'https://example.test/snoovatars/user_alice.png',
  )
  assert.equal(second.me.avatarUrl, first.me.avatarUrl)
  assert.equal(t.avatarCalls.get('user_alice'), 1)

  const missingFirst = (await getState(
    t.deps,
    t.ctx('missing', postId),
  )) as StateRsp
  const missingSecond = (await getState(
    t.deps,
    t.ctx('missing', postId),
  )) as StateRsp
  assert.equal(missingFirst.me.avatarUrl, undefined)
  assert.equal(missingSecond.me.avatarUrl, undefined)
  assert.equal(t.avatarCalls.get('user_missing'), 1)
})

test('archive lists recent daily posts and drops deleted posts', async () => {
  const t = setup()
  const older = await createDailyPost(t.deps, '2026-12-01')
  const today = await createDailyPost(t.deps, utcDate(T0))
  const state = (await getState(t.deps, t.ctx('a', today.postId))) as StateRsp
  assert.equal(state.archive.length, 2)
  assert.equal(state.archive[0]?.date, '2026-12-02')
  assert.equal(state.archive[1]?.date, '2026-12-01')

  await onPostDelete(t.deps, older.postId)
  const cleaned = (await getState(t.deps, t.ctx('a', today.postId))) as StateRsp
  assert.equal(cleaned.archive.length, 1)
  assert.equal(cleaned.archive[0]?.date, '2026-12-02')
})

test('late replay is marked late and earns no streak or league points', async () => {
  const t = setup()
  const older = await createDailyPost(t.deps, '2026-12-01')
  const dish = await dishOf(t.deps, t.ctx('a', older.postId))
  const tree = JSON.parse(
    (await t.store.get(keysForTests.tree(dish.id))) as string,
  )
  await start(t.deps, t.ctx('a', older.postId, T0))
  const result = (await setNet(t.deps, t.ctx('a', older.postId, T0 + 40_000), {
    net: perfectNet(dish, tree),
    moves: 4,
  })) as ResultRsp
  assert.equal(result.result.late, true)
  assert.equal(result.league.points, 0)
  assert.equal(result.me.streak, 0)
})

test('growing is counted in five-minute window and set publishes a safe event', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))

  await start(t.deps, t.ctx('a', postId))
  let state = (await getState(t.deps, t.ctx('a', postId))) as StateRsp
  assert.equal(state.stats.growing, 1)

  t.setNow(T0 + 301_000)
  state = (await getState(t.deps, t.ctx('a', postId))) as StateRsp
  assert.equal(state.stats.growing, 0)

  t.setNow(T0)
  await start(t.deps, t.ctx('a', postId))
  const result = await setNet(t.deps, t.ctx('a', postId), {
    net: starNet(dish),
    moves: 4,
  })
  assert.ok('result' in result)
  state = (await getState(t.deps, t.ctx('a', postId))) as StateRsp
  assert.equal(state.stats.growing, 0)
  assert.ok(
    t.log.some(line => /^live .+ set (perfect|close|grown) \d+$/.test(line)),
  )
})

test('weekly league awards daily points and uses solve time as tie-breaker', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  const tree = JSON.parse(
    (await t.store.get(keysForTests.tree(dish.id))) as string,
  )

  await start(t.deps, t.ctx('a', postId, T0))
  const first = (await setNet(t.deps, t.ctx('a', postId, T0 + 95_000), {
    net: perfectNet(dish, tree),
    moves: 6,
  })) as ResultRsp
  assert.equal(first.league.points, 3)
  assert.equal(first.league.rank, 1)
  assert.equal(first.league.top[0]?.points, 3)

  await start(t.deps, t.ctx('b', postId, T0))
  const second = (await setNet(t.deps, t.ctx('b', postId, T0 + 40_000), {
    net: perfectNet(dish, tree),
    moves: 6,
  })) as ResultRsp
  assert.equal(second.league.points, 3)
  assert.equal(second.league.rank, 1)
  assert.equal(second.league.top[0]?.name, 'user_b')
})

test('perfect set: medal, rank, stats, first perfect, streak and flair', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  await start(t.deps, t.ctx('a', postId, T0))
  const tree = JSON.parse(
    (await t.store.get(keysForTests.tree(dish.id))) as string,
  )
  const r = (await setNet(t.deps, t.ctx('a', postId, T0 + 95_000), {
    net: perfectNet(dish, tree),
    moves: 6,
  })) as ResultRsp
  assert.equal(r.result.medal, 'perfect')
  assert.equal(r.result.rank, 1)
  assert.equal(r.result.solveSeconds, 95)
  assert.equal(r.stats.perfects, 1)
  assert.equal(r.stats.firstPerfect, 'user_a')
  assert.equal(r.me.streak, 1)
  assert.ok(t.log.includes('flair user_a Streak 1 · 1 perfect'))
  assert.match(r.share, /Perfect/)
  assert.ok(r.perfect.edges.length >= dish.oats.length - 1)
})

test('ranking: shorter first, then faster; a second set never overwrites the first', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  const tree = JSON.parse(
    (await t.store.get(keysForTests.tree(dish.id))) as string,
  )
  for (const u of ['slow', 'fast', 'star'])
    await start(t.deps, t.ctx(u, postId, T0))
  await setNet(t.deps, t.ctx('star', postId, T0 + 10_000), {
    net: starNet(dish),
    moves: 4,
  })
  await setNet(t.deps, t.ctx('slow', postId, T0 + 300_000), {
    net: perfectNet(dish, tree),
    moves: 9,
  })
  const fast = (await setNet(t.deps, t.ctx('fast', postId, T0 + 60_000), {
    net: perfectNet(dish, tree),
    moves: 7,
  })) as ResultRsp
  assert.deepEqual(
    fast.top.map(row => row.name),
    ['user_fast', 'user_slow', 'user_star'],
  )
  assert.equal(fast.total, 3)
  assert.equal(fast.others.length, 3)
  assert.equal(
    fast.stats.histogram.reduce((a, b) => a + b, 0),
    3,
  )
  // The star player cannot replace their result with a better one.
  const again = (await setNet(t.deps, t.ctx('star', postId, T0 + 400_000), {
    net: perfectNet(dish, tree),
    moves: 1,
  })) as ResultRsp
  assert.notEqual(again.result.medal, 'perfect')
  assert.equal(again.result.rank, 3)
})

test('skipping /api/start ranks you last among equal lengths', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  const tree = JSON.parse(
    (await t.store.get(keysForTests.tree(dish.id))) as string,
  )
  const sneaky = (await setNet(t.deps, t.ctx('sneaky', postId, T0 + 1000), {
    net: perfectNet(dish, tree),
    moves: 1,
  })) as ResultRsp
  assert.equal(sneaky.result.solveSeconds, 999_999)
  await start(t.deps, t.ctx('honest', postId, T0))
  const honest = (await setNet(t.deps, t.ctx('honest', postId, T0 + 500_000), {
    net: perfectNet(dish, tree),
    moves: 5,
  })) as ResultRsp
  assert.equal(honest.result.rank, 1)
})

test('invalid networks are rejected with 400', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  const net = starNet(dish)
  net.n.pop()
  net.e.pop()
  const r = await setNet(t.deps, t.ctx('a', postId), {net, moves: 1})
  assert.ok('fail' in r && r.fail.status === 400)
})

test('streaks: consecutive days count, a gap resets, old dishes do not count', async () => {
  const t = setup()
  const days = [0, 1, 2, 4].map(d => T0 + d * DAY)
  let last: ResultRsp | undefined
  for (const at of days) {
    t.setNow(at)
    const {postId} = await createDailyPost(t.deps, utcDate(at))
    const dish = await dishOf(t.deps, t.ctx('a', postId, at))
    await start(t.deps, t.ctx('a', postId, at))
    last = (await setNet(t.deps, t.ctx('a', postId, at + 5000), {
      net: starNet(dish),
      moves: 3,
    })) as ResultRsp
    if (at === days[2]) assert.equal(last.me.streak, 3)
  }
  assert.equal(last?.me.streak, 1, 'missing a day resets the streak')
  assert.equal(last?.me.bestStreak, 3)
  // Playing a dish from three days ago does not touch the streak.
  t.setNow(T0 + 5 * DAY)
  const old =
    (await t.store.hGet(keysForTests.daily, utcDate(T0 + 3 * DAY))) ??
    (await createDailyPost(t.deps, utcDate(T0 + 3 * DAY))).postId
  const oldDish = await dishOf(t.deps, t.ctx('a', old, T0 + 5 * DAY))
  const r = (await setNet(t.deps, t.ctx('a', old, T0 + 5 * DAY), {
    net: starNet(oldDish),
    moves: 2,
  })) as ResultRsp
  assert.equal(
    r.me.streak,
    1,
    'unchanged: the old dish neither extends nor resets it',
  )
  assert.equal(
    (await t.store.hGetAll(keysForTests.user('a'))).lastDay,
    utcDate(T0 + 4 * DAY),
  )
  // Two days later with no play, the streak reads 0.
  const later = (await getState(
    t.deps,
    t.ctx('a', old, T0 + 7 * DAY),
  )) as StateRsp
  assert.equal(later.me.streak, 0)
})

test('comment my result replies to the sticky comment once, with server-built text', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  const early = await commentResult(t.deps, t.ctx('a', postId))
  assert.ok('fail' in early && early.fail.status === 409)
  await start(t.deps, t.ctx('a', postId))
  await setNet(t.deps, t.ctx('a', postId), {net: starNet(dish), moves: 4})
  await commentResult(t.deps, t.ctx('a', postId))
  await commentResult(t.deps, t.ctx('a', postId))
  const replies = t.log.filter(l => l.startsWith('reply'))
  assert.equal(replies.length, 1)
  assert.match(
    replies[0] ?? '',
    /^reply t1_s_t3_p1 \+\d+\.\d% · \d+\.\d mm · 4 moves/,
  )
})

test('deleting a post removes what was stored for it', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  await start(t.deps, t.ctx('a', postId))
  await setNet(t.deps, t.ctx('a', postId), {net: starNet(dish), moves: 4})
  await onPostDelete(t.deps, postId)
  assert.equal(await t.store.get(keysForTests.post(postId)), undefined)
  assert.equal(await t.store.zCard(keysForTests.board(dish.id)), 0)
  assert.deepEqual(await t.store.hGetAll(keysForTests.res(dish.id)), {})
})

const ring = (n: number, r: number, turn = 0): Vec[] =>
  Array.from({length: n}, (_, i) => ({
    x: Math.round(r * Math.cos(turn + (2 * Math.PI * i) / n) * 100) / 100,
    y: Math.round(r * Math.sin(turn + (2 * Math.PI * i) / n) * 100) / 100,
  }))

test('dish maker: login required, bad dishes refused, good ones posted as the player', async () => {
  const t = setup()
  const body = {oats: ring(6, 26), salt: [], title: 'Hex trap'}
  const anon = await createCustomPost(t.deps, t.ctx(undefined, 't3_x'), body)
  assert.ok('fail' in anon && anon.fail.status === 401)
  const bad = await createCustomPost(t.deps, t.ctx('m', 't3_x'), {
    ...body,
    oats: ring(2, 26),
  })
  assert.ok('fail' in bad && bad.fail.status === 400)
  const ok = await createCustomPost(t.deps, t.ctx('m', 't3_x'), body)
  assert.ok(!('fail' in ok))
  assert.ok(
    t.log.some(l => l === 'post as player Blobway dish by u/user_m: Hex trap'),
  )
  // The new post plays like any dish, but is not a daily dish (no streak).
  const dish = await dishOf(t.deps, t.ctx('p', ok.postId))
  assert.equal(dish.by, 'user_m')
  await start(t.deps, t.ctx('p', ok.postId))
  const r = (await setNet(t.deps, t.ctx('p', ok.postId), {
    net: starNet(dish),
    moves: 5,
  })) as ResultRsp
  assert.equal(r.result.rank, 1)
  assert.equal(r.me.streak, 0)
})

test('dish maker: three dishes a day per player', async () => {
  const t = setup()
  for (let i = 0; i < 3; i++) {
    const r = await createCustomPost(t.deps, t.ctx('m', 't3_x'), {
      oats: ring(5, 24, i),
      salt: [],
      title: `Dish ${i}`,
    })
    assert.ok(!('fail' in r))
  }
  const fourth = await createCustomPost(t.deps, t.ctx('m', 't3_x'), {
    oats: ring(5, 24, 9),
    salt: [],
    title: 'Dish 4',
  })
  assert.ok('fail' in fourth && fourth.fail.status === 429)
  t.setNow(T0 + DAY)
  const tomorrow = await createCustomPost(
    t.deps,
    t.ctx('m', 't3_x', T0 + DAY),
    {oats: ring(5, 24, 3), salt: [], title: 'Next day'},
  )
  assert.ok(!('fail' in tomorrow))
})

test('Community Sunday: the best-voted player dish of the week becomes the daily dish, once', async () => {
  const t = setup()
  // T0 is Wed 2 Dec; Sunday is 6 Dec.
  await createDailyPost(t.deps, utcDate(T0))
  const a = await createCustomPost(
    t.deps,
    t.ctx('maker_a', 't3_x', T0 + 3_600_000),
    {oats: ring(6, 27), salt: [], title: 'Six of the best'},
  )
  const b = await createCustomPost(
    t.deps,
    t.ctx('maker_b', 't3_x', T0 + 7_200_000),
    {oats: ring(7, 30), salt: [], title: 'Lucky seven'},
  )
  assert.ok(!('fail' in a) && !('fail' in b))
  t.scores.set(a.postId, 9)
  t.scores.set(b.postId, 4)
  const sunday = Date.parse('2026-12-06T00:01:00Z')
  t.setNow(sunday)
  const s1 = await createDailyPost(t.deps, '2026-12-06')
  assert.equal(s1.community, true)
  const dish = await dishOf(t.deps, t.ctx(undefined, s1.postId, sunday))
  assert.equal(dish.by, 'user_maker_a')
  assert.equal(dish.number, 5)
  assert.match(dish.title, /^Community Sunday: Six of the best$/)
  assert.ok(
    t.log.some(l =>
      /^post Blobway #5 · Sun 6 Dec · Community Sunday: Six of the best by u\/user_maker_a$/.test(
        l,
      ),
    ),
  )
  // It counts for streaks like any daily dish.
  await start(t.deps, t.ctx('p', s1.postId, sunday))
  const r = (await setNet(t.deps, t.ctx('p', s1.postId, sunday + 60_000), {
    net: starNet(dish),
    moves: 6,
  })) as ResultRsp
  assert.equal(r.me.streak, 1)
  // Next Sunday the featured dish is not picked again; b is too old by then.
  const next = await createDailyPost(t.deps, '2026-12-13')
  assert.equal(next.community, false)
})

test(`Community Sunday needs a post score of at least ${COMMUNITY_MIN_SCORE}`, async () => {
  const t = setup()
  await createDailyPost(t.deps, utcDate(T0))
  const a = await createCustomPost(
    t.deps,
    t.ctx('maker_a', 't3_x', T0 + 1000),
    {oats: ring(6, 27), salt: [], title: 'Quiet one'},
  )
  assert.ok(!('fail' in a))
  t.scores.set(a.postId, COMMUNITY_MIN_SCORE - 1)
  const s = await createDailyPost(t.deps, '2026-12-06')
  assert.equal(s.community, false)
})

test('a real-map day replaces the generated dish on its date', async () => {
  const t = setup()
  await createDailyPost(t.deps, '2026-12-02')
  const r = await createDailyPost(t.deps, '2026-12-10')
  const dish = await dishOf(t.deps, t.ctx(undefined, r.postId))
  assert.equal(dish.style, 'map')
  assert.equal(dish.number, 9)
  assert.match(dish.title, /^Around Tokyo: 8 cities$/)
  assert.ok(
    t.log.some(l =>
      /^post Blobway #9 · Thu 10 Dec · Around Tokyo: 8 cities$/.test(l),
    ),
  )
})

test('day recap edits the stickied comment with the day numbers', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const empty = await dayRecap(t.deps, utcDate(T0))
  assert.match(empty.text, /nobody has grown this dish yet/)
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  const tree = JSON.parse(
    (await t.store.get(keysForTests.tree(dish.id))) as string,
  )
  await start(t.deps, t.ctx('a', postId))
  await setNet(t.deps, t.ctx('a', postId), {
    net: perfectNet(dish, tree),
    moves: 6,
  })
  await start(t.deps, t.ctx('b', postId))
  await setNet(t.deps, t.ctx('b', postId), {net: starNet(dish), moves: 4})
  const r = await dayRecap(t.deps, utcDate(T0))
  assert.equal(r.edited, true)
  assert.match(
    r.text,
    /^Blobway #1 results: 2 grown, 50% found the perfect network\. First to the perfect network: u\/user_a\./,
  )
  assert.ok(
    t.log.some(l =>
      l.startsWith(`edit t1_s_${postId} Blobway #1 results: 2 grown`),
    ),
  )
})

test('install wiki content is created through the Reddit adapter', async () => {
  const t = setup()
  await t.deps.reddit.ensureWiki(
    'blobway',
    '# Blobway\n\nDrag from the yellow slime to an oat.',
  )
  assert.ok(t.log.some(l => l === 'wiki blobway # Blobway'))
})

test('start-here dish is a fixed unranked four-oat practice post', async () => {
  const t = setup()
  const r = await createStartHerePost(t.deps)
  const dish = await dishOf(t.deps, t.ctx('a', r.postId))
  assert.equal(dish.number, 0)
  assert.equal(dish.oats.length, 4)
  assert.equal(dish.title, 'Start here')
  assert.equal(dish.salt.length, 0)
  assert.ok(t.log.some(l => l.includes('Blobway · Start here')))
  assert.ok(t.log.some(l => l.startsWith('sticky ')))
})

test('map practice posts take turns through the maps and stay unranked', async () => {
  const t = setup()
  const a = await createMapPracticePost(t.deps, T0)
  const b = await createMapPracticePost(t.deps, T0 + 1000)
  assert.equal(a.title, 'Around Tokyo: 8 cities')
  assert.equal(b.title, 'Across Kenya: 8 towns')
  const dish = await dishOf(t.deps, t.ctx('a', b.postId))
  assert.equal(dish.number, 0)
  assert.equal(dish.style, 'map')
  assert.deepEqual(dish.labels?.slice(0, 2), ['Nairobi', 'Mombasa'])
  assert.ok(t.log.some(l => l.endsWith('Blobway · Across Kenya: 8 towns')))
})

test('a comment Reddit refuses is reported and can be tried again', async () => {
  const t = setup()
  const {postId} = await createDailyPost(t.deps, utcDate(T0))
  const dish = await dishOf(t.deps, t.ctx('a', postId))
  await start(t.deps, t.ctx('a', postId))
  await setNet(t.deps, t.ctx('a', postId), {net: starNet(dish), moves: 4})
  const real = t.deps.reddit.replyAsUser
  t.deps.reddit.replyAsUser = async () => {
    throw Error('not approved yet')
  }
  const refused = await commentResult(t.deps, t.ctx('a', postId))
  assert.ok('fail' in refused && refused.fail.status === 502)
  t.deps.reddit.replyAsUser = real
  assert.deepEqual(await commentResult(t.deps, t.ctx('a', postId)), {ok: true})
  assert.ok(t.log.some(l => l.startsWith('reply ')))
})
