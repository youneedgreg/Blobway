/**
 * HTTP routing over plain Node request/response objects, shaped like Reddit's
 * bare Devvit template. Used by the Devvit server and the local harness.
 */
import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {Endpoint, EndpointMethod, type ErrorRsp} from '../shared/api.ts'
import {utcDate} from '../shared/dish.ts'
import {
  type Ctx,
  commentResult,
  createCustomPost,
  createDailyPost,
  createMapPracticePost,
  createPracticePost,
  createStartHerePost,
  type Deps,
  dayRecap,
  type Fail,
  getState,
  onPostDelete,
  setNet,
  start,
  subscribe,
} from './game.ts'

export type RouterDeps = Deps & {ctx: (req: IncomingMessage) => Ctx}

export function createRouter(deps: RouterDeps) {
  return async function onReq(
    req: IncomingMessage,
    rsp: ServerResponse,
  ): Promise<void> {
    try {
      await route(deps, req, rsp)
    } catch (err) {
      const msg = `server error; ${err instanceof Error ? err.stack : err}`
      console.error(msg)
      writeJson(rsp, 500, {
        error: 'server error',
        status: 500,
      } satisfies ErrorRsp)
    }
  }
}

async function route(
  deps: RouterDeps,
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  const path = (req.url ?? '').split('?')[0]?.slice(1) as Endpoint
  const method = (EndpointMethod as Record<string, string>)[path]
  if (!method || method !== req.method) {
    writeJson(rsp, 404, {error: 'not found', status: 404} satisfies ErrorRsp)
    return
  }
  const ctx = deps.ctx(req)
  let out: unknown
  switch (path) {
    case Endpoint.State:
      out = await getState(deps, ctx)
      break
    case Endpoint.Start:
      out = await start(deps, ctx)
      break
    case Endpoint.Set:
      out = await setNet(deps, ctx, await readJson(req))
      break
    case Endpoint.Comment:
      out = await commentResult(deps, ctx)
      break
    case Endpoint.Subscribe:
      out = await subscribe(deps, ctx)
      break
    case Endpoint.MakeDish:
      out = await createCustomPost(deps, ctx, await readJson(req))
      break
    case Endpoint.CronDaily:
    case Endpoint.OnAppInstall: {
      const r = await createDailyPost(deps, utcDate(ctx.now))
      if (path === Endpoint.OnAppInstall && ctx.subredditName) {
        await deps.reddit.ensureWiki(
          ctx.subredditName,
          [
            '# Blobway',
            '',
            'Drag from the yellow slime to an oat to grow a tendril.',
            'Drag from the middle of a tendril to branch.',
            'Branch points slide to the shortest spot automatically.',
            'Tap a tendril to cut it.',
            'Slime cannot cross salt; grow around it.',
            'When every oat is fed, tap Set.',
            '',
            '**Medals:** Perfect, Within 2%, Every oat fed.',
            'The weekly league runs Monday-Sunday UTC.',
          ].join('\n'),
        )
      }
      console.log(
        `daily dish ${utcDate(ctx.now)}: ${r.created ? 'created' : 'exists'} ${r.postId}`,
      )
      out = path === Endpoint.CronDaily ? {status: 'ok'} : {}
      break
    }
    case Endpoint.MenuPostToday: {
      const r = await createDailyPost(deps, utcDate(ctx.now))
      out = {
        showToast: {
          text: r.created
            ? "Today's dish is posted."
            : "Today's dish was already posted.",
          appearance: 'success',
        },
      }
      break
    }
    case Endpoint.MenuPostPractice: {
      const r = await createPracticePost(deps, String(ctx.now))
      out = {
        showToast: {text: 'Practice dish posted.', appearance: 'success'},
        navigateTo: r.url,
      }
      break
    }
    case Endpoint.MenuPostStartHere: {
      const r = await createStartHerePost(deps)
      out = {
        showToast: {text: 'Start-here dish posted.', appearance: 'success'},
        navigateTo: r.url,
      }
      break
    }
    case Endpoint.MenuPostMap: {
      const r = await createMapPracticePost(deps, ctx.now)
      out = {
        showToast: {
          text: `Practice map posted: ${r.title}`,
          appearance: 'success',
        },
        navigateTo: r.url,
      }
      break
    }
    case Endpoint.CronRecap: {
      const r = await dayRecap(deps, utcDate(ctx.now))
      console.log(
        `day recap ${utcDate(ctx.now)}: ${r.edited ? 'edited' : 'skipped'} ${r.text}`,
      )
      out = {status: 'ok'}
      break
    }
    case Endpoint.MenuRecap: {
      const r = await dayRecap(deps, utcDate(ctx.now))
      out = {
        showToast: {
          text: r.edited
            ? 'Recap posted in the stickied comment.'
            : 'No daily post or sticky comment today.',
          appearance: r.edited ? 'success' : 'neutral',
        },
      }
      break
    }
    case Endpoint.OnPostDelete: {
      const body = (await readJson(req)) as {
        postId?: string
        post?: {id?: string}
      } | null
      const id = body?.postId ?? body?.post?.id
      if (id) await onPostDelete(deps, id)
      out = {}
      break
    }
    default:
      path satisfies never
      out = {error: 'not found', status: 404}
  }
  if (out && typeof out === 'object' && 'fail' in out) {
    const f = (out as Fail).fail
    writeJson(rsp, f.status, f)
    return
  }
  writeJson(rsp, 200, out)
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Uint8Array[] = []
  req.on('data', chunk => chunks.push(chunk))
  await once(req, 'end')
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function writeJson(rsp: ServerResponse, status: number, json: unknown): void {
  const body = JSON.stringify(json)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
