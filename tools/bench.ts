/**
 * Solver benchmark: how long the exact solver takes for each dish size.
 * Run: npm run bench
 */
import {mulberry32} from '../src/shared/rng.ts'
import {steinerTree} from '../src/shared/steiner.ts'

const rnd = mulberry32(2026)
console.log('n  runs  median ms  max ms  max topologies  all exact')
for (const n of [4, 5, 6, 7, 8, 9, 10]) {
  const times: number[] = []
  let maxVisited = 0
  let allExact = true
  const runs = n >= 10 ? 10 : 30
  for (let i = 0; i < runs; i++) {
    const pts = Array.from({length: n}, () => {
      // points inside a 38 mm radius disc, as in a dish
      const r = 38 * Math.sqrt(rnd())
      const a = 2 * Math.PI * rnd()
      return {x: r * Math.cos(a), y: r * Math.sin(a)}
    })
    const t0 = performance.now()
    const t = steinerTree(pts)
    times.push(performance.now() - t0)
    maxVisited = Math.max(maxVisited, t.visited)
    allExact &&= t.exact
  }
  times.sort((a, b) => a - b)
  const med = times[Math.floor(times.length / 2)] as number
  const max = times[times.length - 1] as number
  console.log(
    `${String(n).padEnd(3)}${String(runs).padEnd(6)}${med.toFixed(1).padStart(9)}${max.toFixed(1).padStart(8)}${String(maxVisited).padStart(16)}  ${allExact}`,
  )
}
