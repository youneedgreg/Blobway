/**
 * Server game logic. No Devvit imports: everything Reddit-specific comes in
 * through `Deps`, so this runs the same under Devvit, in tests and in the
 * local harness.
 */
import type {
  BoardRow,
  DishArchiveEntry,
  DishStats,
  ErrorRsp,
  League,
  LeagueRow,
  LiveMessage,
  Me,
  OkRsp,
  ResultRsp,
  SetReq,
  StateRsp,
} from '../shared/api.ts'
import {
  type DishWithTree,
  dailyDish,
  dishHeading,
  isDish,
  practiceDish,
  utcDate,
  weekday,
} from '../shared/dish.ts'
import type {Vec} from '../shared/geometry.ts'
import {
  checkMakerInput,
  MAKER,
  makeCustomDish,
  parseMakerInput,
} from '../shared/maker.ts'
import {MAP_DAYS, MAPS, mapDish} from '../shared/maps.ts'
import {checkNet, encodeNet} from '../shared/network.ts'
import {boardScore, medalFor, overPercent, shareText} from '../shared/score.ts'
import {steinerTree} from '../shared/steiner.ts'
import type {CompactNet, Dish, Medal, SetResult} from '../shared/types.ts'
import type {Store} from './store.ts'

/** Everything the game needs to know about the current request. */
export type Ctx = {
  userId: string | undefined
  username: string | undefined
  postId: string | undefined
  subredditName: string | undefined
  postData: unknown
  now: number
}

/** The Reddit calls the game makes. Devvit supplies the real ones. */
export type RedditPort = {
  ensureWiki(subredditName: string, content: string): Promise<void>
  publishLive(channel: string, message: LiveMessage): Promise<void>
  /** Public snoovatar URL, or undefined when the account has no snoovatar. */
  snoovatarUrl(username: string): Promise<string | undefined>
  /**
   * Create a dish post. With `byUser`, the post is made on the player's own
   * account (a Reddit user action: explicit button, reportable text).
   */
  submitDishPost(opts: {
    title: string
    dish: Dish
    fallback: string
    byUser?: {text: string}
  }): Promise<{id: string; url: string}>
  /** Current score (upvotes minus downvotes) of a post. */
  postScore(postId: string): Promise<number>
  /** App-account comment on a post, stickied. Returns the comment id. */
  stickyComment(postId: string, text: string): Promise<string>
  /** Reply to a comment as the signed-in user (needs approval to post as them). */
  replyAsUser(commentId: string, text: string): Promise<void>
  /** Replace the text of one of the app's own comments. */
  editComment(commentId: string, text: string): Promise<void>
  setUserFlair(
    subredditName: string,
    username: string,
    text: string,
  ): Promise<void>
  subscribeUser(): Promise<void>
}

export type Deps = {store: Store; reddit: RedditPort}

export type Fail = {fail: ErrorRsp}
const fail = (
  status: number,
  error: string,
  extra: Partial<ErrorRsp> = {},
): Fail => ({
  fail: {error, status, ...extra},
})

/** Per-dish data is kept 30 days, per-player data 30 days after last play (Devvit Rules). */
const DISH_TTL = 30 * 86_400
const USER_TTL = 30 * 86_400
const SAMPLE_SIZE = 80

const K = {
  secret: 'bw:secret',
  post: (postId: string) => `bw:post:${postId}`,
  tree: (dishId: string) => `bw:tree:${dishId}`,
  daily: 'bw:daily',
  lock: (date: string) => `bw:lock:${date}`,
  start: (d: string) => `bw:d:${d}:start`,
  board: (d: string) => `bw:d:${d}:board`,
  res: (d: string) => `bw:d:${d}:res`,
  stats: (d: string) => `bw:d:${d}:stats`,
  sample: (d: string) => `bw:d:${d}:sample`,
  sticky: (d: string) => `bw:d:${d}:sticky`,
  user: (u: string) => `bw:u:${u}`,
  epoch: 'bw:epoch',
  /** Player-made dish posts, scored by creation time. */
  custom: 'bw:custom',
  /** Player-made dish post id -> date it was featured on a Sunday. */
  featured: 'bw:featured',
  practice: 'bw:practice',
  avatar: (username: string) => `bw:avatar:${username}`,
  growing: (dishId: string) => `bw:d:${dishId}:growing`,
  league: (week: string) => `bw:league:${week}`,
  leagueTime: (week: string) => `bw:league:${week}:time`,
}

type StoredResult = {
  length: number
  medal: Medal
  over: number
  moves: number
  secs: number
  setAt: number
  name: string
  net: CompactNet
  commented?: boolean
}

export async function getSecret(store: Store): Promise<string> {
  const have = await store.get(K.secret)
  if (have) return have
  const fresh = globalThis.crypto.randomUUID()
  await store.set(K.secret, fresh, {nx: true})
  return (await store.get(K.secret)) ?? fresh
}

function addDays(date: string, days: number): string {
  return utcDate(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
}

function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((day + 6) % 7))
}

async function updateLeague(
  deps: Deps,
  ctx: Ctx,
  dish: Dish,
  medal: Medal,
  solveSeconds: number,
): Promise<void> {
  if (!ctx.userId || dish.number <= 0 || dish.date !== utcDate(ctx.now)) {
    return
  }
  const week = weekStart(dish.date)
  const points = medal === 'perfect' ? 3 : medal === 'close' ? 2 : 1
  const timeKey = K.leagueTime(week)
  const oldPoints = Number(
    (await deps.store.hGet(timeKey, `points:${ctx.userId}`)) ?? 0,
  )
  const oldTime = Number(
    (await deps.store.hGet(timeKey, `time:${ctx.userId}`)) ?? 0,
  )
  const totalPoints = oldPoints + points
  const totalTime = oldTime + solveSeconds
  await deps.store.hSet(timeKey, {
    [`points:${ctx.userId}`]: String(totalPoints),
    [`time:${ctx.userId}`]: String(totalTime),
    [`name:${ctx.userId}`]: ctx.username ?? 'someone',
  })
  await deps.store.zAdd(K.league(week), {
    member: ctx.userId,
    score: totalPoints * 1_000_000_000_000 - totalTime,
  })
  await deps.store.expire(timeKey, 35 * 86_400)
  await deps.store.expire(K.league(week), 35 * 86_400)
}

async function readLeague(deps: Deps, ctx: Ctx, dish: Dish): Promise<League> {
  const week = weekStart(dish.date)
  const board = K.league(week)
  const timeKey = K.leagueTime(week)
  const topIds = await deps.store.zRange(board, 0, 9, {
    by: 'rank',
    reverse: true,
  })
  const top: LeagueRow[] = []
  for (const {member} of topIds) {
    const points = Number(
      (await deps.store.hGet(timeKey, `points:${member}`)) ?? 0,
    )
    const solveSeconds = Number(
      (await deps.store.hGet(timeKey, `time:${member}`)) ?? 0,
    )
    const name = (await deps.store.hGet(timeKey, `name:${member}`)) ?? 'someone'
    top.push({name, points, solveSeconds})
  }
  const points = ctx.userId
    ? Number((await deps.store.hGet(timeKey, `points:${ctx.userId}`)) ?? 0)
    : 0
  const total = await deps.store.zCard(board)
  let rank = 0
  if (ctx.userId && points > 0) {
    const ascending = await deps.store.zRank(board, ctx.userId)
    if (ascending !== undefined) rank = total - ascending
  }
  return {
    week,
    points,
    rank,
    total,
    top,
  }
}

/** The dish for the current post: Redis first, then the post's own data. */
export async function dishForPost(
  deps: Deps,
  ctx: Ctx,
): Promise<Dish | undefined> {
  if (!ctx.postId) return undefined
  const raw = await deps.store.get(K.post(ctx.postId))
  if (raw) {
    const d = JSON.parse(raw) as unknown
    if (isDish(d)) return d
  }
  return isDish(ctx.postData) ? ctx.postData : undefined
}

async function perfectTree(
  deps: Deps,
  dish: Dish,
): Promise<{points: Vec[]; edges: [number, number][]}> {
  const raw = await deps.store.get(K.tree(dish.id))
  if (raw) return JSON.parse(raw) as {points: Vec[]; edges: [number, number][]}
  const t = steinerTree(dish.oats)
  const tree = {points: t.points, edges: t.edges}
  await deps.store.set(K.tree(dish.id), JSON.stringify(tree))
  return tree
}

async function snoovatarUrl(
  deps: Deps,
  username: string,
): Promise<string | undefined> {
  const key = K.avatar(username)
  const cached = await deps.store.get(key)
  if (cached === '') return undefined
  if (cached) return cached
  let url: string | undefined
  try {
    url = await deps.reddit.snoovatarUrl(username)
  } catch (err) {
    console.warn(`snoovatar lookup failed for u/${username}`, err)
  }
  await deps.store.set(key, url ?? '', {
    expiration: new Date(Date.now() + 7 * 86_400_000),
  })
  return url
}

async function readMe(deps: Deps, ctx: Ctx): Promise<Me> {
  if (!ctx.userId) {
    return {
      loggedIn: false,
      username: null,
      streak: 0,
      bestStreak: 0,
      sets: 0,
      perfects: 0,
      subscribed: false,
    }
  }
  const u = await deps.store.hGetAll(K.user(ctx.userId))
  const today = utcDate(ctx.now)
  const last = u.lastDay ?? ''
  const alive = last === today || last === addDays(today, -1)
  return {
    loggedIn: true,
    username: ctx.username ?? null,
    avatarUrl: ctx.username
      ? await snoovatarUrl(deps, ctx.username)
      : undefined,
    streak: alive ? Number(u.streak ?? 0) : 0,
    bestStreak: Number(u.best ?? 0),
    sets: Number(u.sets ?? 0),
    perfects: Number(u.perfects ?? 0),
    subscribed: u.sub === '1',
  }
}

async function readStats(
  deps: Deps,
  dish: Dish,
  now = Date.now(),
): Promise<DishStats> {
  const s = await deps.store.hGetAll(K.stats(dish.id))
  const firstPerfect = s.firstPerfect ?? null
  const growingKey = K.growing(dish.id)
  await deps.store.zRemRangeByScore(growingKey, 0, now - 300_000)
  return {
    growers: Number(s.sets ?? 0),
    perfects: Number(s.perfects ?? 0),
    growing: await deps.store.zCard(growingKey),
    histogram: [0, 1, 2, 3, 4, 5].map(i => Number(s[`h${i}`] ?? 0)),
    firstPerfect,
    firstPerfectAvatarUrl: firstPerfect
      ? await snoovatarUrl(deps, firstPerfect)
      : undefined,
  }
}

function bucket(medal: Medal, over: number): number {
  if (medal === 'perfect') return 0
  if (over < 1) return 1
  if (over < 2) return 2
  if (over < 5) return 3
  if (over < 10) return 4
  return 5
}

async function readArchive(deps: Deps, ctx: Ctx): Promise<DishArchiveEntry[]> {
  const dates = await deps.store.hGetAll(K.daily)
  const entries: DishArchiveEntry[] = []
  for (const [date, postId] of Object.entries(dates).sort((a, b) =>
    b[0].localeCompare(a[0]),
  )) {
    const raw = await deps.store.get(K.post(postId))
    if (!raw) continue
    const dish = JSON.parse(raw) as Dish
    if (dish.number <= 0) continue
    let medal: Medal | null = null
    if (ctx.userId) {
      const resultRaw = await deps.store.hGet(K.res(dish.id), ctx.userId)
      if (resultRaw) medal = (JSON.parse(resultRaw) as StoredResult).medal
    }
    entries.push({
      number: dish.number,
      date,
      title: dish.title,
      postId,
      medal,
      late: date !== utcDate(ctx.now),
    })
    if (entries.length >= 14) break
  }
  return entries
}

export async function getState(deps: Deps, ctx: Ctx): Promise<StateRsp | Fail> {
  const dish = await dishForPost(deps, ctx)
  if (!dish) return fail(404, 'no dish on this post')
  const today = dish.number > 0 && dish.date === utcDate(ctx.now)
  const prev =
    dish.number > 0
      ? await deps.store.hGet(K.daily, addDays(dish.date, -1))
      : undefined
  const me = await readMe(deps, ctx)
  const stats = await readStats(deps, dish, ctx.now)
  let result: ResultRsp | null = null
  if (ctx.userId && (await deps.store.hGet(K.res(dish.id), ctx.userId))) {
    const r = await resultFor(deps, ctx, dish)
    if (!('fail' in r)) result = r
  }
  return {
    dish,
    today,
    me,
    stats,
    prevPostId: prev ?? null,
    result,
    archive: await readArchive(deps, ctx),
  }
}

/** Called when the game view opens: the server clock starts the solve timer. */
export async function start(deps: Deps, ctx: Ctx): Promise<OkRsp | Fail> {
  const dish = await dishForPost(deps, ctx)
  if (!dish) return fail(404, 'no dish on this post')
  if (ctx.userId) {
    await deps.store.hSetNX(K.start(dish.id), ctx.userId, String(ctx.now))
    await deps.store.expire(K.start(dish.id), DISH_TTL)
    await deps.store.zAdd(K.growing(dish.id), {
      member: ctx.userId,
      score: ctx.now,
    })
    await deps.store.expire(K.growing(dish.id), DISH_TTL)
  }
  return {ok: true}
}

export async function setNet(
  deps: Deps,
  ctx: Ctx,
  body: unknown,
): Promise<ResultRsp | Fail> {
  if (!ctx.userId)
    return fail(401, 'log in to set your network', {needLogin: true})
  const dish = await dishForPost(deps, ctx)
  if (!dish) return fail(404, 'no dish on this post')
  const userId = ctx.userId
  if (await deps.store.hGet(K.res(dish.id), userId)) {
    // One set per dish. Return the stored result instead of overwriting it.
    return resultFor(deps, ctx, dish)
  }
  const req = body as Partial<SetReq> | null
  const check = checkNet(req?.net, dish)
  if (!check.ok) return fail(400, `invalid network: ${check.error}`)
  const moves = Number.isInteger(req?.moves)
    ? Math.min(Math.max(req?.moves as number, 0), 999)
    : 0
  const length = Math.round(check.length * 100) / 100
  const medal = medalFor(length, dish.perfect)
  const over = overPercent(length, dish.perfect)
  const startRaw = await deps.store.hGet(K.start(dish.id), userId)
  // No start record means the client skipped /api/start: rank it last on ties.
  const secs = startRaw
    ? Math.max(0, Math.round((ctx.now - Number(startRaw)) / 1000))
    : 999_999
  const name = ctx.username ?? 'someone'
  const net = encodeNet(check.net)
  const stored: StoredResult = {
    length,
    medal,
    over,
    moves,
    secs,
    setAt: ctx.now,
    name,
    net,
  }
  const won = await deps.store.hSetNX(
    K.res(dish.id),
    userId,
    JSON.stringify(stored),
  )
  if (!won) return resultFor(deps, ctx, dish) // a parallel request got there first
  await deps.store.zAdd(K.board(dish.id), {
    member: userId,
    score: boardScore(length, secs),
  })
  await deps.store.zRem(K.growing(dish.id), [userId])
  const rank = ((await deps.store.zRank(K.board(dish.id), userId)) ?? 0) + 1
  await deps.reddit.publishLive(dish.id, {kind: 'set', medal, rank})
  await deps.store.hIncrBy(K.stats(dish.id), 'sets', 1)
  await deps.store.hIncrBy(K.stats(dish.id), `h${bucket(medal, over)}`, 1)
  if (medal === 'perfect') {
    await deps.store.hIncrBy(K.stats(dish.id), 'perfects', 1)
    await deps.store.hSetNX(K.stats(dish.id), 'firstPerfect', name)
  }
  await addToSample(deps, dish, net)
  for (const key of [
    K.res(dish.id),
    K.board(dish.id),
    K.stats(dish.id),
    K.sample(dish.id),
  ]) {
    await deps.store.expire(key, DISH_TTL)
  }
  await updateLeague(deps, ctx, dish, medal, secs)
  await updatePlayer(deps, ctx, dish, medal)
  return resultFor(deps, ctx, dish)
}

async function addToSample(
  deps: Deps,
  dish: Dish,
  net: CompactNet,
): Promise<void> {
  const raw = await deps.store.get(K.sample(dish.id))
  const list = raw ? (JSON.parse(raw) as CompactNet[]) : []
  if (list.length >= SAMPLE_SIZE) return
  list.push(net)
  await deps.store.set(K.sample(dish.id), JSON.stringify(list))
}

/** Streak: consecutive daily dishes set on their own day (or the day after). */
async function updatePlayer(
  deps: Deps,
  ctx: Ctx,
  dish: Dish,
  medal: Medal,
): Promise<void> {
  const userId = ctx.userId as string
  const key = K.user(userId)
  const u = await deps.store.hGetAll(key)
  const today = utcDate(ctx.now)
  const eligible = dish.number > 0 && dish.date === today
  let streak = Number(u.streak ?? 0)
  const last = u.lastDay ?? ''
  if (eligible && dish.date > last) {
    streak = last === addDays(dish.date, -1) ? streak + 1 : 1
    await deps.store.hSet(key, {streak: String(streak), lastDay: dish.date})
    if (streak > Number(u.best ?? 0))
      await deps.store.hSet(key, {best: String(streak)})
  }
  await deps.store.hIncrBy(key, 'sets', 1)
  const perfects =
    medal === 'perfect'
      ? await deps.store.hIncrBy(key, 'perfects', 1)
      : Number(u.perfects ?? 0)
  await deps.store.expire(key, USER_TTL)
  // Flair shows the streak and perfect count. Failure (permissions) is not fatal.
  if (ctx.subredditName && ctx.username && (streak > 0 || perfects > 0)) {
    const parts = [
      streak > 0 ? `Streak ${streak}` : '',
      perfects > 0 ? `${perfects} perfect` : '',
    ]
    const text = parts.filter(Boolean).join(' · ')
    if (u.flair !== text) {
      try {
        await deps.reddit.setUserFlair(ctx.subredditName, ctx.username, text)
        await deps.store.hSet(key, {flair: text})
      } catch (err) {
        console.warn(
          `flair not set: ${err instanceof Error ? err.message : err}`,
        )
      }
    }
  }
}

async function resultFor(
  deps: Deps,
  ctx: Ctx,
  dish: Dish,
): Promise<ResultRsp | Fail> {
  const userId = ctx.userId
  if (!userId) return fail(401, 'log in', {needLogin: true})
  const raw = await deps.store.hGet(K.res(dish.id), userId)
  if (!raw) return fail(404, 'not set yet')
  const r = JSON.parse(raw) as StoredResult
  const rank = ((await deps.store.zRank(K.board(dish.id), userId)) ?? 0) + 1
  const total = await deps.store.zCard(K.board(dish.id))
  const topIds = await deps.store.zRange(K.board(dish.id), 0, 9, {by: 'rank'})
  const top: BoardRow[] = []
  for (const {member} of topIds) {
    const row = await deps.store.hGet(K.res(dish.id), member)
    if (!row) continue
    const t = JSON.parse(row) as StoredResult
    top.push({
      name: t.name,
      length: t.length,
      seconds: t.secs,
      medal: t.medal,
      avatarUrl: await snoovatarUrl(deps, t.name),
    })
  }
  const sampleRaw = await deps.store.get(K.sample(dish.id))
  const others = sampleRaw ? (JSON.parse(sampleRaw) as CompactNet[]) : []
  const me = await readMe(deps, ctx)
  const result: SetResult = {
    length: r.length,
    medal: r.medal,
    late: dish.date !== utcDate(ctx.now),
    over: r.over,
    moves: r.moves,
    solveSeconds: r.secs,
    rank,
    setAt: r.setAt,
  }
  return {
    result,
    total,
    stats: await readStats(deps, dish, ctx.now),
    top,
    others,
    perfect: await perfectTree(deps, dish),
    me,
    share: shareText(dish, {...r, streak: me.streak}),
    mine: r.net,
    league: await readLeague(deps, ctx, dish),
    commented: r.commented === true,
    canComment: Boolean(ctx.postId),
  }
}

/** Post the player's result as a reply to the dish's stickied results comment. */
export async function commentResult(
  deps: Deps,
  ctx: Ctx,
): Promise<OkRsp | Fail> {
  if (!ctx.userId) return fail(401, 'log in to comment', {needLogin: true})
  const dish = await dishForPost(deps, ctx)
  if (!dish || !ctx.postId) return fail(404, 'no dish on this post')
  const raw = await deps.store.hGet(K.res(dish.id), ctx.userId)
  if (!raw) return fail(409, 'set your network first')
  const r = JSON.parse(raw) as StoredResult
  if (r.commented) return {ok: true}
  let sticky = await deps.store.get(K.sticky(dish.id))
  if (!sticky) {
    sticky = await deps.reddit.stickyComment(ctx.postId, stickyText(dish))
    await deps.store.set(K.sticky(dish.id), sticky)
    await deps.store.expire(K.sticky(dish.id), DISH_TTL)
  }
  const me = await readMe(deps, ctx)
  // The text is built here from stored data, never taken from the client.
  try {
    await deps.reddit.replyAsUser(
      sticky,
      shareText(dish, {...r, streak: me.streak}),
    )
  } catch (err) {
    // For example, before Reddit approves the app to post as its players.
    console.error(`comment as u/${ctx.username} refused: ${err}`)
    return fail(502, 'Reddit did not accept the comment. Try again later.')
  }
  await deps.store.hSet(K.res(dish.id), {
    [ctx.userId]: JSON.stringify({...r, commented: true}),
  })
  return {ok: true}
}

export async function subscribe(deps: Deps, ctx: Ctx): Promise<OkRsp | Fail> {
  if (!ctx.userId) return fail(401, 'log in to subscribe', {needLogin: true})
  try {
    await deps.reddit.subscribeUser()
  } catch (err) {
    console.error(`subscribe for u/${ctx.username} refused: ${err}`)
    return fail(502, 'Reddit did not accept the subscription. Try again later.')
  }
  await deps.store.hSet(K.user(ctx.userId), {sub: '1'})
  await deps.store.expire(K.user(ctx.userId), USER_TTL)
  return {ok: true}
}

function stickyText(dish: Dish): string {
  const label =
    dish.number > 0 || dish.by ? dishHeading(dish) : 'This practice dish'
  return `${label} results go here. Tap "Comment my result" after you set your network, or reply with your thoughts. No spoilers in the first line, please.`
}

function fallbackText(dish: Dish): string {
  return `${dishHeading(dish)}: join all ${dish.oats.length} oats with the least slime. Open this post in the Reddit app or on new Reddit to play.`
}

export function postTitle(dish: Dish): string {
  const day = new Date(`${dish.date}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
  if (dish.number > 0) {
    const credit = dish.by ? ` by u/${dish.by}` : ''
    return `Blobway #${dish.number} · ${day} · ${dish.title}${credit}`
  }
  if (dish.by) return `Blobway dish by u/${dish.by}: ${dish.title}`
  return `Blobway · ${dish.title}`
}

/** Day the app first posted a dish here: that day is dish #1. */
async function getEpoch(store: Store, date: string): Promise<string> {
  const have = await store.get(K.epoch)
  if (have) return have
  await store.set(K.epoch, date, {nx: true})
  return (await store.get(K.epoch)) ?? date
}

/** Sundays only: the best-voted player-made dish of the past week, if any. */
async function communityPick(
  deps: Deps,
  date: string,
): Promise<{postId: string; dish: Dish} | undefined> {
  if (weekday(date) !== 0) return undefined
  const end = Date.parse(`${date}T00:00:00Z`)
  const all = await deps.store.zRange(K.custom, 0, -1, {by: 'rank'})
  const recent = all
    .filter(x => x.score >= end - 7 * 86_400_000 && x.score < end)
    .slice(-50)
  let best: {postId: string; dish: Dish; score: number} | undefined
  for (const {member} of recent) {
    if (await deps.store.hGet(K.featured, member)) continue
    const raw = await deps.store.get(K.post(member))
    if (!raw) continue
    let score = 0
    try {
      score = await deps.reddit.postScore(member)
    } catch {
      continue
    }
    if (score < COMMUNITY_MIN_SCORE) continue
    if (!best || score > best.score)
      best = {postId: member, dish: JSON.parse(raw) as Dish, score}
  }
  return best
}

/** A player-made dish needs at least this post score to become Community Sunday. */
export const COMMUNITY_MIN_SCORE = 2

/** Create today's (or a given day's) dish post once. Safe to call repeatedly. */
export async function createDailyPost(
  deps: Deps,
  date: string,
): Promise<{postId: string; created: boolean; community: boolean}> {
  const existing = await deps.store.hGet(K.daily, date)
  if (existing) return {postId: existing, created: false, community: false}
  const locked = await deps.store.set(K.lock(date), '1', {
    nx: true,
    expiration: new Date(Date.now() + 120_000),
  })
  if (!locked) {
    const again = await deps.store.hGet(K.daily, date)
    if (again) return {postId: again, created: false, community: false}
    throw Error(`daily post for ${date} is being created by another request`)
  }
  const secret = await getSecret(deps.store)
  const epoch = await getEpoch(deps.store, date)
  const mapSet = MAPS[MAP_DAYS[date] ?? '']
  const generated = dailyDish(date, secret, epoch)
  // Real-map days replace the generated dish (Community Sunday still wins on a Sunday).
  const base = mapSet ? mapDish(mapSet, date, generated.dish.number) : generated
  let dish = base.dish
  let tree: {points: Vec[]; edges: [number, number][]} = base.tree
  const pick = await communityPick(deps, date)
  if (pick) {
    // Community Sunday: today's daily dish is a copy of the week's favourite
    // player-made dish, credited to its maker. It counts for streaks.
    dish = {
      ...pick.dish,
      id: `d-${date}`,
      date,
      number: generated.dish.number,
      title: `Community Sunday: ${pick.dish.title}`,
    }
    tree = await perfectTree(deps, pick.dish)
  }
  const post = await deps.reddit.submitDishPost({
    title: postTitle(dish),
    dish,
    fallback: fallbackText(dish),
  })
  await deps.store.set(K.post(post.id), JSON.stringify(dish))
  await deps.store.set(
    K.tree(dish.id),
    JSON.stringify({points: tree.points, edges: tree.edges}),
  )
  await deps.store.hSet(K.daily, {[date]: post.id})
  if (pick) await deps.store.hSet(K.featured, {[pick.postId]: date})
  await addSticky(deps, post.id, dish)
  return {postId: post.id, created: true, community: Boolean(pick)}
}

async function addSticky(
  deps: Deps,
  postId: string,
  dish: Dish,
): Promise<void> {
  try {
    const sticky = await deps.reddit.stickyComment(postId, stickyText(dish))
    await deps.store.set(K.sticky(dish.id), sticky)
    await deps.store.expire(K.sticky(dish.id), DISH_TTL)
  } catch (err) {
    console.warn(
      `sticky comment not created: ${err instanceof Error ? err.message : err}`,
    )
  }
}

/** The day recap: the stickied comment is edited with the day's numbers. */
export function recapText(dish: Dish, stats: DishStats): string {
  const head = `${dishHeading(dish)} results`
  if (stats.growers === 0)
    return `${head}: nobody has grown this dish yet. Be the first, then reply here.`
  const pct = Math.round((100 * stats.perfects) / stats.growers)
  const first = stats.firstPerfect
    ? ` First to the perfect network: u/${stats.firstPerfect}.`
    : ' Nobody found the perfect network.'
  return `${head}: ${stats.growers} grown, ${pct}% found the perfect network.${first} Reply with your result below; no spoilers in the first line, please.`
}

export async function dayRecap(
  deps: Deps,
  date: string,
): Promise<{edited: boolean; text: string}> {
  const postId = await deps.store.hGet(K.daily, date)
  if (!postId) return {edited: false, text: ''}
  const raw = await deps.store.get(K.post(postId))
  if (!raw) return {edited: false, text: ''}
  const dish = JSON.parse(raw) as Dish
  const sticky = await deps.store.get(K.sticky(dish.id))
  let text = recapText(dish, await readStats(deps, dish))
  if (weekday(date) === 0) {
    const week = weekStart(date)
    const leader = (
      await deps.store.zRange(K.league(week), 0, 0, {
        by: 'rank',
        reverse: true,
      })
    )[0]
    if (leader) {
      const name =
        (await deps.store.hGet(K.leagueTime(week), `name:${leader.member}`)) ??
        'someone'
      const points = Number(
        (await deps.store.hGet(
          K.leagueTime(week),
          `points:${leader.member}`,
        )) ?? 0,
      )
      text += ` Weekly league champion: u/${name} with ${points} points.`
    }
  }
  if (!sticky) return {edited: false, text}
  await deps.reddit.editComment(sticky, text)
  return {edited: true, text}
}

/** Post a player-made dish from the maker screen (explicit button press). */
export async function createCustomPost(
  deps: Deps,
  ctx: Ctx,
  body: unknown,
): Promise<{postId: string; url: string; perfect: number} | Fail> {
  if (!ctx.userId || !ctx.username)
    return fail(401, 'log in to post a dish', {needLogin: true})
  const input = parseMakerInput(body)
  if (!input) return fail(400, 'could not read the dish')
  const {issues, tree} = checkMakerInput(input)
  if (issues.length > 0 || !tree)
    return fail(400, issues[0]?.message ?? 'invalid dish')
  const today = utcDate(ctx.now)
  const made = await deps.store.hIncrBy(K.user(ctx.userId), `made:${today}`, 1)
  await deps.store.expire(K.user(ctx.userId), USER_TTL)
  if (made > MAKER.perDay) {
    await deps.store.hIncrBy(K.user(ctx.userId), `made:${today}`, -1)
    return fail(
      429,
      `You can post ${MAKER.perDay} dishes a day. Try again tomorrow.`,
    )
  }
  const {dish} = makeCustomDish(
    input,
    ctx.username,
    today,
    String(ctx.now),
    tree,
  )
  let post: {id: string; url: string}
  try {
    post = await deps.reddit.submitDishPost({
      title: postTitle(dish),
      dish,
      fallback: fallbackText(dish),
      byUser: {
        text: `${dish.title}: a Blobway dish with ${dish.oats.length} oats, made by u/${ctx.username}.`,
      },
    })
  } catch (err) {
    await deps.store.hIncrBy(K.user(ctx.userId), `made:${today}`, -1)
    throw err
  }
  await deps.store.set(K.post(post.id), JSON.stringify(dish))
  await deps.store.set(
    K.tree(dish.id),
    JSON.stringify({points: tree.points, edges: tree.edges}),
  )
  await deps.store.zAdd(K.custom, {member: post.id, score: ctx.now})
  await addSticky(deps, post.id, dish)
  return {postId: post.id, url: post.url, perfect: dish.perfect}
}

/** A practice post with a random dish (moderator menu). Not ranked for streaks. */
export async function createPracticePost(
  deps: Deps,
  seed: string,
): Promise<{postId: string; url: string}> {
  return postPractice(deps, practiceDish(seed, 6))
}

export async function createStartHerePost(
  deps: Deps,
): Promise<{postId: string; url: string}> {
  const made = practiceDish('start-here', 4)
  made.dish.title = 'Start here'
  made.dish.id = 'p-start-here'
  const post = await postPractice(deps, made)
  await deps.reddit.stickyComment(
    post.postId,
    'Welcome to Blobway. Drag yellow slime to oats, branch from the middle of tendrils, and avoid salt. Tap Set when every oat is fed.',
  )
  return post
}

/**
 * An unranked practice post of a real-map dish, so a map day can be tried, or
 * filmed for the demo, before its date. Each press posts the next map in turn.
 */
export async function createMapPracticePost(
  deps: Deps,
  now: number,
): Promise<{postId: string; url: string; title: string}> {
  const ids = Object.keys(MAPS)
  const turn = await deps.store.hIncrBy(K.practice, 'map', 1)
  const map = MAPS[ids[(turn - 1) % ids.length] ?? '']
  if (!map) throw Error('no maps defined')
  const made = mapDish(map, utcDate(now), 0)
  const dish: Dish = {...made.dish, id: `p-map-${now}`}
  const post = await postPractice(deps, {dish, tree: made.tree})
  return {...post, title: dish.title}
}

async function postPractice(
  deps: Deps,
  {dish, tree}: Pick<DishWithTree, 'dish' | 'tree'>,
): Promise<{postId: string; url: string}> {
  const post = await deps.reddit.submitDishPost({
    title: postTitle(dish),
    dish,
    fallback: fallbackText(dish),
  })
  await deps.store.set(K.post(post.id), JSON.stringify(dish))
  await deps.store.set(
    K.tree(dish.id),
    JSON.stringify({points: tree.points, edges: tree.edges}),
  )
  return {postId: post.id, url: post.url}
}

/** Post deleted: remove what we stored about it (Devvit Rules, user deletions). */
export async function onPostDelete(deps: Deps, postId: string): Promise<void> {
  const raw = await deps.store.get(K.post(postId))
  if (!raw) return
  const dish = JSON.parse(raw) as Dish
  await deps.store.del(
    K.post(postId),
    K.tree(dish.id),
    K.start(dish.id),
    K.board(dish.id),
    K.res(dish.id),
    K.stats(dish.id),
    K.sample(dish.id),
    K.sticky(dish.id),
  )
}

export const keysForTests = K
