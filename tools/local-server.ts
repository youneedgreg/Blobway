/**
 * Local harness: play Blobway in a normal browser without Reddit.
 *
 *   npm run local            then open http://localhost:5173/
 *   PORT=5199 npm run local
 *   SEED_PLAYERS=25 npm run local   adds 25 fake local players (testing only)
 *   DATE=2026-12-10 npm run local   previews the dish for any UTC date (e.g. a map day)
 *
 * The same server code as on Reddit, with an in-memory store and a fake
 * Reddit (posts, comments and flair are printed, not sent). Add ?user=name to
 * a page address to play signed in as that name; leave it off to play logged out.
 */
import {readFile} from 'node:fs/promises'
import {createServer, type IncomingMessage} from 'node:http'
import {extname, join, normalize} from 'node:path'
import {
  type Ctx,
  createDailyPost,
  dishForPost,
  type RedditPort,
  setNet,
  start,
} from '../src/server/game.ts'
import {createRouter} from '../src/server/router.ts'
import {MemoryStore} from '../src/server/store.ts'
import {utcDate} from '../src/shared/dish.ts'
import {
  encodeNet,
  grow,
  isComplete,
  newNet,
  settle,
} from '../src/shared/network.ts'

const port = Number(process.env.PORT ?? 5173)
const root = join(import.meta.dirname, '..', 'public')
const store = new MemoryStore()
let postCount = 0

const reddit: RedditPort = {
  async ensureWiki(subredditName, content) {
    console.log(`[fake reddit] wiki r/${subredditName}/blobway:\n${content}`)
  },
  async publishLive(channel, message) {
    console.log(
      `[fake realtime] ${channel}: ${message.kind} ${message.medal} #${message.rank}`,
    )
  },
  async snoovatarUrl(username) {
    const initial = username.slice(0, 1).toUpperCase()
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><rect width="28" height="28" rx="14" fill="#F2C230"/><text x="14" y="18" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="700" fill="#3B2F1E">${initial}</text></svg>`
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  },
  async submitDishPost({title, byUser}) {
    postCount++
    console.log(
      `[fake reddit] new post${byUser ? ' (as the player)' : ''}: ${title}`,
    )
    return {
      id: `t3_local${postCount}`,
      url: `http://localhost:${port}/splash.html?post=t3_local${postCount}`,
    }
  },
  async postScore(_postId) {
    return 1
  },
  async stickyComment(postId, text) {
    console.log(`[fake reddit] sticky comment on ${postId}: ${text}`)
    return `t1_sticky_${postId}`
  },
  async replyAsUser(commentId, text) {
    console.log(`[fake reddit] reply to ${commentId}:\n${text}`)
  },
  async editComment(commentId, text) {
    console.log(`[fake reddit] edit ${commentId}: ${text}`)
  },
  async setUserFlair(sub, username, text) {
    console.log(`[fake reddit] flair r/${sub} u/${username}: ${text}`)
  },
  async subscribeUser() {
    console.log('[fake reddit] subscribed')
  },
}

const today = process.env.DATE ?? utcDate()
const {postId: todayPost} = await createDailyPost({store, reddit}, today)

function ctxFor(req: IncomingMessage): Ctx {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const user = url.searchParams.get('user')
  return {
    userId: user ? `t2_${user}` : undefined,
    username: user ?? undefined,
    postId: url.searchParams.get('post') ?? todayPost,
    subredditName: 'blobway_local',
    postData: undefined,
    now: Date.now(),
  }
}

const api = createRouter({store, reddit, ctx: ctxFor})

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.png': 'image/png',
  '.json': 'application/json',
}

const server = createServer(async (req, rsp) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname.startsWith('/api/')) {
    await api(req, rsp)
    return
  }
  if (url.pathname === '/') {
    rsp.writeHead(302, {Location: '/splash.html?user=you'})
    rsp.end()
    return
  }
  const file = normalize(join(root, url.pathname))
  if (!file.startsWith(root)) {
    rsp.writeHead(403)
    rsp.end()
    return
  }
  try {
    const body = await readFile(file)
    rsp.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
    })
    rsp.end(body)
  } catch {
    rsp.writeHead(404)
    rsp.end('not found')
  }
})

// Optional fake players so the result card has a crowd. Local testing only.
const seed = Number(process.env.SEED_PLAYERS ?? 0)
if (seed > 0) {
  const base: Ctx = {
    userId: undefined,
    username: undefined,
    postId: todayPost,
    subredditName: 'blobway_local',
    postData: undefined,
    now: Date.now(),
  }
  const dish = await dishForPost({store, reddit}, base)
  if (dish) {
    for (let i = 0; i < seed; i++) {
      const ctx = {...base, userId: `t2_fake${i}`, username: `fake_player_${i}`}
      // Each fake player joins oats in a shuffled order from random slime points.
      let net = newNet(dish)
      const order = dish.oats.map((_, k) => k).sort(() => Math.random() - 0.5)
      for (let guard = 0; guard < 200 && !isComplete(net, dish); guard++) {
        for (const oat of order) {
          const from =
            net.edges.length > 0 && Math.random() < 0.6
              ? {
                  kind: 'edge' as const,
                  edge: Math.floor(Math.random() * net.edges.length),
                  t: 0.2 + Math.random() * 0.6,
                }
              : {
                  kind: 'node' as const,
                  node: Math.floor(Math.random() * net.nodes.length),
                }
          const r = grow(net, dish, from, {kind: 'oat', oat})
          if (r.ok) net = settle(r.net, dish)
        }
      }
      if (!isComplete(net, dish)) continue
      await start({store, reddit}, {...ctx, now: ctx.now - 60_000 - i * 5000})
      await setNet({store, reddit}, ctx, {
        net: encodeNet(net),
        moves: dish.oats.length + (i % 4),
      })
    }
    console.log(`seeded ${seed} fake local players`)
  }
}

server.listen(port, () => {
  console.log(
    `Blobway local harness: http://localhost:${port}/  (today's dish post ${todayPost})`,
  )
})
