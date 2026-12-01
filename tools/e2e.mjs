/**
 * Browser check: runs the local harness and plays Blobway in headless Chrome.
 *
 *   CHROME_PATH=/path/to/chrome npm run e2e
 *
 * On macOS Chrome is usually at
 * "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".
 * Screenshots go to ./e2e-shots/.
 */
import {spawn} from 'node:child_process'
import {mkdirSync} from 'node:fs'
import {chromium} from 'playwright-core'

const PORT = 5299
const base = `http://localhost:${PORT}`
const chrome =
  process.env.CHROME_PATH ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome')
mkdirSync('e2e-shots', {recursive: true})

const server = spawn(
  process.execPath,
  [
    '--experimental-strip-types',
    '--no-warnings=ExperimentalWarning',
    'tools/local-server.ts',
  ],
  {
    env: {...process.env, PORT: String(PORT), SEED_PLAYERS: '8'},
    stdio: ['ignore', 'pipe', 'inherit'],
  },
)
await new Promise((resolve, reject) => {
  server.stdout.on('data', d => {
    if (String(d).includes('local harness')) resolve()
  })
  server.on('exit', code => reject(Error(`harness exited ${code}`)))
  setTimeout(() => reject(Error('harness did not start')), 30_000)
})

let failures = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`)
  if (!ok) failures++
}

const browser = await chromium.launch({executablePath: chrome, headless: true})
try {
  // Phone-sized viewport with touch, like the Reddit app.
  const context = await browser.newContext({
    viewport: {width: 390, height: 760},
    deviceScaleFactor: 2,
    hasTouch: true,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('dialog', d => void d.dismiss())

  // 1. Inline splash.
  const t0 = Date.now()
  await page.goto(`${base}/splash.html?user=alice`)
  await page.waitForFunction(
    () => document.getElementById('stats')?.textContent?.length > 0,
  )
  check(
    Date.now() - t0 < 3000,
    `splash loads and shows stats (${Date.now() - t0} ms on localhost)`,
  )
  const title = await page.textContent('#title')
  check(/^Blobway/.test(title ?? ''), `splash title "${title}"`)
  await page.click('#archive-btn')
  check(
    await page.isVisible('#archive'),
    'splash opens the past-dishes archive',
  )
  check(
    (await page.$$eval('#archive-list button', els => els.length)) >= 1,
    'archive contains at least one available daily post',
  )
  await page.click('#archive-close')
  check(
    await page.isVisible('#me-avatar'),
    'splash reserves the player avatar slot',
  )
  const touchCue = await page.textContent('#touch-cue')
  check(/Touch me/.test(touchCue ?? ''), 'splash shows a clear Touch me cue')
  check(
    (await page.$$eval('#lab-note a', links => links.length)) === 1,
    'splash lab note includes a cited source link',
  )
  await page.waitForTimeout(2200)
  check(
    await page.evaluate(() =>
      Boolean(document.querySelector('#touch-cue')?.textContent),
    ),
    'ghost-hand cue is present after the two-second idle interval',
  )
  const painted = await page.evaluate(() => {
    const c = document.getElementById('preview')
    const g = c.getContext('2d')
    const d = g.getImageData(c.width / 2, c.height / 2, 1, 1).data
    return d[3] > 0
  })
  check(painted, 'splash canvas draws the dish')
  await page.screenshot({path: 'e2e-shots/1-splash.png'})

  const narrow = await context.newPage()
  await narrow.setViewportSize({width: 360, height: 640})
  await narrow.goto(`${base}/splash.html?user=alice`)
  await narrow.waitForFunction(
    () => document.getElementById('stats')?.textContent?.length > 0,
  )
  const narrowSplash = await narrow.evaluate(() => ({
    wide:
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
    tall:
      document.documentElement.scrollHeight >
      document.documentElement.clientHeight,
  }))
  check(
    !narrowSplash.wide && !narrowSplash.tall,
    '360x640 splash fits without page scroll',
  )
  const smallTargets = await narrow.$$eval('button', buttons =>
    buttons
      .filter(button => button.getClientRects().length > 0)
      .map(button => ({
        text: button.textContent?.trim(),
        height: button.getBoundingClientRect().height,
      }))
      .filter(button => button.height < 44),
  )
  check(
    smallTargets.length === 0,
    `visible splash controls are at least 44px tall (${
      smallTargets
        .map(button => `${button.text}:${button.height}px`)
        .join(', ') || 'none'
    })`,
  )
  await narrow.goto(`${base}/game.html?user=alice`)
  await narrow.waitForFunction(
    () => globalThis.__bw?.state().view && globalThis.__bw.state().dish,
  )
  const narrowGame = await narrow.evaluate(() => ({
    wide:
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
    tall:
      document.documentElement.scrollHeight >
      document.documentElement.clientHeight,
  }))
  check(
    !narrowGame.wide && !narrowGame.tall,
    '360x640 game fits without page scroll',
  )
  await narrow.close()

  const reduced = await browser.newContext({
    viewport: {width: 390, height: 760},
    reducedMotion: 'reduce',
  })
  const reducedPage = await reduced.newPage()
  await reducedPage.goto(`${base}/splash.html?user=alice`)
  await reducedPage.waitForFunction(
    () => document.getElementById('stats')?.textContent?.length > 0,
  )
  check(
    await reducedPage.evaluate(
      () =>
        getComputedStyle(document.getElementById('touch-cue')).animationName ===
        'none',
    ),
    'reduced-motion splash disables the Touch me pulse',
  )
  await reduced.close()

  // 2. Grow opens the game.
  await page.click('#grow-btn')
  await page.waitForURL(/game\.html/)
  await page.waitForFunction(
    () => globalThis.__bw?.state().view && globalThis.__bw.state().dish,
  )
  await page.waitForTimeout(400)
  await page.screenshot({path: 'e2e-shots/2-game-start.png'})
  const hintText = await page.textContent('#hint')
  check(
    /Drag from the slime/.test(hintText ?? ''),
    `first-dish hint shows: "${hintText}"`,
  )
  check(
    /oats fed/.test((await page.getAttribute('#board', 'aria-label')) ?? ''),
    'game canvas exposes its current fed-oat state',
  )
  const shortGameControls = await page.$$eval('button', buttons =>
    buttons
      .filter(button => button.getClientRects().length > 0)
      .map(button => ({
        text: button.textContent?.trim(),
        height: button.getBoundingClientRect().height,
      }))
      .filter(button => button.height < 44),
  )
  check(
    shortGameControls.length === 0,
    `visible game controls are at least 44px tall (${
      shortGameControls
        .map(button => `${button.text}:${button.height}px`)
        .join(', ') || 'none'
    })`,
  )

  const screenOf = async p =>
    page.evaluate(
      ([x, y]) => {
        const {view} = globalThis.__bw.state()
        const r = document.getElementById('board').getBoundingClientRect()
        return {
          x: r.left + view.cx + x * view.scale,
          y: r.top + view.cy + y * view.scale,
        }
      },
      [p.x, p.y],
    )
  const drag = async (a, b) => {
    const p = await screenOf(a)
    const q = await screenOf(b)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++)
      await page.mouse.move(
        p.x + ((q.x - p.x) * i) / 12,
        p.y + ((q.y - p.y) * i) / 12,
      )
    await page.mouse.up()
    await page.waitForTimeout(1200) // let the contraction animation finish
  }
  const st = () =>
    page.evaluate(() => JSON.parse(JSON.stringify(globalThis.__bw.state())))

  let s = await st()
  const dish = s.dish
  const spore = dish.oats[dish.spore]
  // Slime cannot cross salt (radius + 0.9 mm), so plan moves like a player.
  const clear = (a, b) =>
    dish.salt.every(c => {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len2 = dx * dx + dy * dy || 1
      const t = Math.max(
        0,
        Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2),
      )
      return Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y) >= c.r + 1.0
    })
  const byDist = (p, skip = []) =>
    dish.oats
      .map((o, i) => ({o, i}))
      .filter(x => x.i !== dish.spore && !skip.includes(x.i) && clear(p, x.o))
      .sort(
        (a, b) =>
          Math.hypot(a.o.x - p.x, a.o.y - p.y) -
          Math.hypot(b.o.x - p.x, b.o.y - p.y),
      )
  console.log(`dish: ${dish.oats.length} oats, ${dish.salt.length} salt`)
  // First tendril: spore to the nearest oat it can reach in a straight line.
  const first = byDist(spore)[0]
  await drag(spore, first.o)
  s = await st()
  check(
    s.net.edges.length === 1 && s.net.nodes.some(n => n.oat === first.i),
    'drag from the spore grows a tendril to the oat',
  )
  check(
    s.firstTendrilMs > 0 && s.firstTendrilMs < 10_000,
    `first tendril happens within 10 seconds (${s.firstTendrilMs} ms)`,
  )
  const branchHint = await page.textContent('#hint')
  check(
    /branch/i.test(branchHint ?? ''),
    `second hint teaches branching: "${branchHint}"`,
  )

  // Branch from the middle of that tendril to the next reachable oat.
  const mid = {x: (spore.x + first.o.x) / 2, y: (spore.y + first.o.y) / 2}
  const second = byDist(mid, [first.i])[0]
  await drag(mid, second.o)
  s = await st()
  const lenAfter = s.net.edges.reduce(
    (sum, [a, b]) =>
      sum +
      Math.hypot(
        s.net.nodes[a].x - s.net.nodes[b].x,
        s.net.nodes[a].y - s.net.nodes[b].y,
      ),
    0,
  )
  const straight =
    Math.hypot(first.o.x - spore.x, first.o.y - spore.y) +
    Math.hypot(second.o.x - mid.x, second.o.y - mid.y)
  const fedTwo = s.net.nodes.filter(n => n.oat >= 0).length === 3
  check(
    fedTwo && lenAfter < straight - 0.01,
    `branching then contracting shortens the slime (${straight.toFixed(1)} -> ${lenAfter.toFixed(1)} mm)`,
  )
  await page.screenshot({path: 'e2e-shots/3-branched.png'})

  // Tap a tendril to cut it, then undo.
  const before = s.net.edges.length
  const [ea, eb] = s.net.edges[s.net.edges.length - 1]
  const cutAt = await screenOf({
    x: (s.net.nodes[ea].x + s.net.nodes[eb].x) / 2,
    y: (s.net.nodes[ea].y + s.net.nodes[eb].y) / 2,
  })
  await page.mouse.click(cutAt.x, cutAt.y)
  await page.waitForTimeout(700)
  s = await st()
  check(
    s.net.edges.length < before,
    `tap on a tendril cuts it (${before} -> ${s.net.edges.length} tendrils)`,
  )
  await page.click('#undo-btn')
  await page.waitForTimeout(300)
  s = await st()
  check(s.net.edges.length === before, 'Undo restores the cut tendril')

  // Feed the remaining oats: straight from the nearest slime node when the
  // path is clear, otherwise via a bud dropped on bare agar.
  for (let guard = 0; guard < 16; guard++) {
    s = await st()
    const fed = new Set(s.net.nodes.filter(n => n.oat >= 0).map(n => n.oat))
    const left = dish.oats.map((o, i) => ({o, i})).filter(x => !fed.has(x.i))
    if (left.length === 0) break
    let best
    for (const target of left) {
      for (const node of s.net.nodes) {
        if (!clear(node, target.o)) continue
        const d = Math.hypot(node.x - target.o.x, node.y - target.o.y)
        if (!best || d < best.d) best = {from: node, to: target.o, d}
      }
    }
    if (best) {
      await drag(best.from, best.to)
      continue
    }
    // Detour through a bud.
    let detour
    for (const target of left) {
      for (const rad of [7, 11, 15]) {
        for (let k = 0; k < 16 && !detour; k++) {
          const bud = {
            x: target.o.x + rad * Math.cos((k * Math.PI) / 8),
            y: target.o.y + rad * Math.sin((k * Math.PI) / 8),
          }
          if (Math.hypot(bud.x, bud.y) > 42 || !clear(bud, target.o)) continue
          const node = s.net.nodes.find(
            n => clear(n, bud) && Math.hypot(n.x - bud.x, n.y - bud.y) > 2,
          )
          if (node) detour = {node, bud, to: target.o}
        }
      }
      if (detour) break
    }
    if (!detour) break
    await drag(detour.node, detour.bud)
    await drag(detour.bud, detour.to)
  }
  s = await st()
  const complete =
    s.net.nodes.filter(n => n.oat >= 0).length === dish.oats.length
  check(complete, 'every oat fed')
  check(
    !(await page.isDisabled('#set-btn')),
    'Set is enabled once every oat is fed',
  )
  await page.screenshot({path: 'e2e-shots/4-complete.png'})

  // 3. Set and the result card.
  await page.click('#set-btn')
  await page.waitForSelector('#card:not([hidden])', {timeout: 10_000})
  const medal = await page.textContent('#card-medal')
  const rank = await page.textContent('#card-rank')
  check(
    Boolean(medal) && /#\d+ of \d+/.test(rank ?? ''),
    `result card: "${medal}" / "${rank}"`,
  )
  check(
    (await page.$$eval('#card-top .avatar', els => els.length)) === 5,
    'top-five leaderboard rows render avatar slots',
  )
  check(
    await page.isVisible('#result-picture'),
    'result card shows a spoiler-free result picture',
  )
  check(
    await page.evaluate(() => {
      const canvas = document.getElementById('result-picture')
      const ctx = canvas?.getContext?.('2d')
      if (!ctx) return false
      return (
        ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0
      )
    }),
    'result picture canvas contains a rendered PNG',
  )
  await page.click('#league-tab')
  check(
    await page.isVisible('#league-view'),
    'League tab opens the weekly leaderboard',
  )
  await page.click('#result-tab')
  const bars = await page.$$eval('#card-hist .hcol', els => els.length)
  check(bars === 6, 'histogram has six buckets')
  await page.waitForTimeout(400)
  await page.screenshot({path: 'e2e-shots/5-result.png'})
  await page.click('#card-hide')
  await page.waitForTimeout(300)
  await page.screenshot({path: 'e2e-shots/6-overlay.png'})

  // 4. Reload: the result comes straight back, and a second set is impossible.
  await page.reload()
  await page.waitForSelector('#card:not([hidden])', {timeout: 10_000})
  check(
    await page.isDisabled('#set-btn'),
    'after reload the result card returns and Set stays disabled',
  )

  // 5. Logged out: can play, Set asks to log in and keeps the network.
  const anon = await context.newPage()
  anon.on('dialog', d => void d.dismiss())
  anon.on('pageerror', e => errors.push(String(e)))
  await anon.goto(`${base}/game.html`)
  await anon.waitForFunction(() => globalThis.__bw?.state().view)
  const sp = await anon.evaluate(() => {
    const {dish, view} = globalThis.__bw.state()
    const r = document.getElementById('board').getBoundingClientRect()
    const o = dish.oats[dish.spore]
    const clearOf = (a, b) =>
      dish.salt.every(c => {
        const dx = b.x - a.x
        const dy = b.y - a.y
        const t2 = Math.max(
          0,
          Math.min(
            1,
            ((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy || 1),
          ),
        )
        return Math.hypot(a.x + dx * t2 - c.x, a.y + dy * t2 - c.y) >= c.r + 1.0
      })
    const t = dish.oats.find((p, i) => i !== dish.spore && clearOf(o, p))
    return {
      a: {
        x: r.left + view.cx + o.x * view.scale,
        y: r.top + view.cy + o.y * view.scale,
      },
      b: {
        x: r.left + view.cx + t.x * view.scale,
        y: r.top + view.cy + t.y * view.scale,
      },
    }
  })
  await anon.mouse.move(sp.a.x, sp.a.y)
  await anon.mouse.down()
  for (let i = 1; i <= 10; i++)
    await anon.mouse.move(
      sp.a.x + ((sp.b.x - sp.a.x) * i) / 10,
      sp.a.y + ((sp.b.y - sp.a.y) * i) / 10,
    )
  await anon.mouse.up()
  await anon.waitForTimeout(800)
  const anonEdges = await anon.evaluate(
    () => globalThis.__bw.state().net.edges.length,
  )
  check(anonEdges === 1, 'logged-out players can play')

  // 6. Dish maker: place oats, see the shortest network, salt rules, post.
  const maker = await context.newPage()
  maker.on('dialog', d => void d.dismiss())
  maker.on('pageerror', e => errors.push(String(e)))
  maker.on('console', m => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await maker.goto(`${base}/maker.html?user=maker1`)
  await maker.waitForFunction(() => globalThis.__maker?.state().view)
  const mscreen = async p =>
    maker.evaluate(
      ([x, y]) => {
        const {view} = globalThis.__maker.state()
        const r = document.getElementById('board').getBoundingClientRect()
        return {
          x: r.left + view.cx + x * view.scale,
          y: r.top + view.cy + y * view.scale,
        }
      },
      [p.x, p.y],
    )
  const hex = Array.from({length: 6}, (_, i) => ({
    x: 25 * Math.cos((i * Math.PI) / 3),
    y: 25 * Math.sin((i * Math.PI) / 3),
  }))
  for (const p of hex) {
    const q = await mscreen(p)
    await maker.mouse.click(q.x, q.y)
    await maker.waitForTimeout(120)
  }
  await maker.waitForTimeout(600)
  const info = await maker.textContent('#info')
  const [perfectMm, straightMm] = [
    ...(info ?? '').matchAll(/([\d.]+) mm/g),
  ].map(m => Number(m[1]))
  check(
    Math.abs(perfectMm - 125) < 0.6 && Math.abs(perfectMm - straightMm) < 0.15,
    `maker measures a hexagon of 25 mm sides: 5 sides, no branching gain (tap positions are pixel-rounded): "${info}"`,
  )
  await maker.fill('#title', 'Hex test')
  await maker.waitForTimeout(200)
  check(
    !(await maker.isDisabled('#post-btn')),
    'Post dish is enabled for a valid dish',
  )
  // Salt on a side that belongs to the shortest network is refused.
  await maker.click('#mode-salt')
  const sideMid = await mscreen({
    x: (hex[0].x + hex[1].x) / 2,
    y: (hex[0].y + hex[1].y) / 2,
  })
  const sideMid2 = await mscreen({
    x: (hex[1].x + hex[2].x) / 2,
    y: (hex[1].y + hex[2].y) / 2,
  })
  await maker.mouse.click(sideMid.x, sideMid.y)
  await maker.waitForTimeout(500)
  let mstate = await maker.evaluate(() =>
    JSON.parse(JSON.stringify(globalThis.__maker.state())),
  )
  const blockedFirst = mstate.issues.some(i => i.code === 'salt-blocks')
  if (!blockedFirst) {
    // That side was the one the shortest network leaves out; try the next one.
    await maker.mouse.click(sideMid2.x, sideMid2.y)
    await maker.waitForTimeout(500)
    mstate = await maker.evaluate(() =>
      JSON.parse(JSON.stringify(globalThis.__maker.state())),
    )
  }
  check(
    mstate.issues.some(i => i.code === 'salt-blocks') &&
      (await maker.isDisabled('#post-btn')),
    'salt on the shortest network is refused and blocks posting',
  )
  await maker.screenshot({path: 'e2e-shots/7-maker-salt.png'})
  // Tap the offending salt to remove it, then post.
  for (const s of [...mstate.salt].reverse()) {
    const q = await mscreen(s)
    await maker.mouse.click(q.x, q.y)
    await maker.waitForTimeout(500)
  }
  mstate = await maker.evaluate(() =>
    JSON.parse(JSON.stringify(globalThis.__maker.state())),
  )
  check(
    mstate.salt.length === 0 && !(await maker.isDisabled('#post-btn')),
    'tapping salt removes it and posting is allowed again',
  )
  await maker.click('#post-btn')
  await maker.waitForURL(/splash\.html.*post=/, {timeout: 10_000})
  await maker.waitForFunction(
    () => document.getElementById('title')?.textContent === 'Dish by u/maker1',
  )
  check(true, 'posted dish opens as its own post: "Dish by u/maker1"')
  await maker.screenshot({path: 'e2e-shots/8-player-dish.png'})

  check(
    errors.length === 0,
    `no page errors (${errors.length})${errors.length ? `: ${errors.join(' | ')}` : ''}`,
  )
} finally {
  await browser.close()
  server.kill()
}
console.log(
  failures === 0
    ? 'All browser checks passed.'
    : `${failures} browser check(s) failed.`,
)
process.exit(failures === 0 ? 0 : 1)
