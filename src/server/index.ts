#!/usr/bin/env -S node --experimental-strip-types --no-warnings=ExperimentalWarning
import {createTelemetryRouter} from '@devvit/analytics/server/reddit'
import {createServer, getServerPort} from '@devvit/web/server'
import express from 'express'
import {devvitCtx, devvitReddit, devvitStore} from './devvit.ts'
import {createRouter} from './router.ts'

const game = createRouter({
  store: devvitStore,
  reddit: devvitReddit,
  ctx: devvitCtx,
})

// Devvit Journeys: the client posts to /api/telemetry/journey/*, which this
// Express router (from @devvit/analytics) forwards to Reddit's telemetry.
const telemetry = express()
telemetry.use(createTelemetryRouter())

const server = createServer(async (req, rsp) => {
  if (req.url?.startsWith('/api/telemetry/')) {
    telemetry(req, rsp)
    return
  }
  await game(req, rsp)
})
const port: number = getServerPort()

server.on('error', err => console.error(`server error; ${err.stack}`))
server.listen(port, () => console.log(`http://localhost:${port}`))
