/**
 * The dish maker: rules for player-made dishes, shared by the maker screen
 * (live feedback) and the server (the check that counts).
 */
import {
  DISH_RADIUS,
  type DishWithTree,
  finishDish,
  OAT_SPACING,
  OAT_ZONE,
} from './dish.ts'
import {
  dist,
  isFiniteVec,
  round,
  segmentDistance,
  type Vec,
} from './geometry.ts'
import {SALT_MARGIN} from './network.ts'
import {hashString} from './rng.ts'
import {type SteinerTree, steinerTree} from './steiner.ts'
import type {Salt} from './types.ts'

export const MAKER = {
  minOats: 4,
  maxOats: 9,
  maxSalt: 3,
  saltSizes: [2.4, 2.9, 3.4],
  titleMax: 40,
  /** Player-made dishes a player may post per UTC day. */
  perDay: 3,
}

export type MakerInput = {oats: Vec[]; salt: Salt[]; title: string}

export type MakerIssueCode =
  | 'few-oats'
  | 'many-oats'
  | 'oat-outside'
  | 'oat-spacing'
  | 'salt-count'
  | 'salt-size'
  | 'salt-outside'
  | 'salt-on-oat'
  | 'salt-overlap'
  | 'salt-blocks'
  | 'title'

export type MakerIssue = {code: MakerIssueCode; message: string; index?: number}

const TITLE_RE = /^[\p{L}\p{N} .,'!?&()-]+$/u

export function cleanTitle(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
}

/** Every rule a player-made dish must pass, with the shortest network when oats are valid. */
export function checkMakerInput(input: MakerInput): {
  issues: MakerIssue[]
  tree: SteinerTree | undefined
} {
  const issues: MakerIssue[] = []
  const {oats, salt} = input
  if (oats.length < MAKER.minOats) {
    issues.push({
      code: 'few-oats',
      message: `Place at least ${MAKER.minOats} oats (${oats.length} so far).`,
    })
  }
  if (oats.length > MAKER.maxOats) {
    issues.push({code: 'many-oats', message: `At most ${MAKER.maxOats} oats.`})
  }
  oats.forEach((o, i) => {
    if (Math.hypot(o.x, o.y) > OAT_ZONE) {
      issues.push({
        code: 'oat-outside',
        message: 'Keep oats away from the rim.',
        index: i,
      })
    }
    for (let j = 0; j < i; j++) {
      if (dist(o, oats[j] as Vec) < OAT_SPACING) {
        issues.push({
          code: 'oat-spacing',
          message: 'Two oats are too close to tap apart.',
          index: i,
        })
        break
      }
    }
  })
  if (salt.length > MAKER.maxSalt) {
    issues.push({
      code: 'salt-count',
      message: `At most ${MAKER.maxSalt} salt crystals.`,
    })
  }
  salt.forEach((s, i) => {
    if (!MAKER.saltSizes.includes(s.r))
      issues.push({code: 'salt-size', message: 'Unknown salt size.', index: i})
    if (Math.hypot(s.x, s.y) + s.r > DISH_RADIUS - 4) {
      issues.push({
        code: 'salt-outside',
        message: 'Keep salt away from the rim.',
        index: i,
      })
    }
    if (oats.some(o => dist(o, s) < s.r + 3.4)) {
      issues.push({
        code: 'salt-on-oat',
        message: 'Salt is touching an oat.',
        index: i,
      })
    }
    for (let j = 0; j < i; j++) {
      const t = salt[j] as Salt
      if (dist(s, t) < s.r + t.r + 2.5) {
        issues.push({
          code: 'salt-overlap',
          message: 'Two salt crystals overlap.',
          index: i,
        })
        break
      }
    }
  })
  const title = cleanTitle(input.title)
  if (
    title.length === 0 ||
    title.length > MAKER.titleMax ||
    !TITLE_RE.test(title)
  ) {
    issues.push({
      code: 'title',
      message: `Give it a name: 1 to ${MAKER.titleMax} letters, numbers, spaces and simple punctuation.`,
    })
  }
  const oatsOk = !issues.some(
    i =>
      i.code.startsWith('oat') ||
      i.code === 'few-oats' ||
      i.code === 'many-oats',
  )
  const tree = oatsOk ? steinerTree(oats) : undefined
  if (tree) {
    salt.forEach((s, i) => {
      const blocks = tree.edges.some(
        ([a, b]) =>
          segmentDistance(s, tree.points[a] as Vec, tree.points[b] as Vec) <
          s.r + SALT_MARGIN + 0.3,
      )
      if (blocks) {
        issues.push({
          code: 'salt-blocks',
          message:
            'That salt sits on the shortest network. Salt may only block tempting wrong paths.',
          index: i,
        })
      }
    })
  }
  return {issues, tree}
}

/** Parse untrusted JSON from the maker screen. Coordinates are rounded to 0.01 mm. */
export function parseMakerInput(raw: unknown): MakerInput | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const r = raw as {oats?: unknown; salt?: unknown; title?: unknown}
  if (!Array.isArray(r.oats) || !Array.isArray(r.salt)) return undefined
  if (r.oats.length > 20 || r.salt.length > 10) return undefined
  const oats: Vec[] = []
  for (const o of r.oats) {
    if (!isFiniteVec(o)) return undefined
    oats.push({x: round(o.x), y: round(o.y)})
  }
  const salt: Salt[] = []
  for (const item of r.salt) {
    const radius = (item as {r?: unknown} | null)?.r
    if (!isFiniteVec(item) || typeof radius !== 'number') return undefined
    salt.push({x: round(item.x), y: round(item.y), r: radius})
  }
  return {oats, salt, title: cleanTitle(r.title)}
}

/** Build a player-made dish. The caller has already checked the input. */
export function makeCustomDish(
  input: MakerInput,
  by: string,
  date: string,
  nonce: string,
  tree?: SteinerTree,
): DishWithTree {
  let spore = 0
  input.oats.forEach((o, i) => {
    const p = input.oats[spore] as Vec
    if (o.x * o.x + o.y * o.y < p.x * p.x + p.y * p.y) spore = i
  })
  const id = `c-${hashString(`${by}|${date}|${nonce}|${JSON.stringify(input.oats)}`).toString(36)}`
  return finishDish(
    {
      id,
      date,
      number: 0,
      title: cleanTitle(input.title),
      style: 'custom',
      radius: DISH_RADIUS,
      spore,
      oats: input.oats,
      salt: input.salt,
      by,
    },
    tree,
  )
}
