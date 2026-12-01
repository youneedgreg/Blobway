/** Endpoints and message shapes shared by the client and the server. */
import type {Vec} from './geometry.ts'
import type {CompactNet, Dish, Medal, SetResult} from './types.ts'

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  State: 'api/state',
  Start: 'api/start',
  Set: 'api/set',
  Comment: 'api/comment',
  Subscribe: 'api/subscribe',
  MakeDish: 'api/dish/create',
  OnAppInstall: 'internal/on/app/install',
  OnPostDelete: 'internal/on/post/delete',
  MenuPostToday: 'internal/menu/post-today',
  MenuPostPractice: 'internal/menu/post-practice',
  MenuPostStartHere: 'internal/menu/post-start-here',
  CronDaily: 'internal/cron/daily-dish',
  CronRecap: 'internal/cron/day-recap',
  MenuRecap: 'internal/menu/recap',
  MenuPostMap: 'internal/menu/post-map',
} as const

export const EndpointMethod = {
  [Endpoint.State]: 'GET',
  [Endpoint.Start]: 'POST',
  [Endpoint.Set]: 'POST',
  [Endpoint.Comment]: 'POST',
  [Endpoint.Subscribe]: 'POST',
  [Endpoint.MakeDish]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnPostDelete]: 'POST',
  [Endpoint.MenuPostToday]: 'POST',
  [Endpoint.MenuPostPractice]: 'POST',
  [Endpoint.MenuPostStartHere]: 'POST',
  [Endpoint.CronDaily]: 'POST',
  [Endpoint.CronRecap]: 'POST',
  [Endpoint.MenuRecap]: 'POST',
  [Endpoint.MenuPostMap]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}

export type ErrorRsp = {error: string; status: number; needLogin?: boolean}

export type Me = {
  loggedIn: boolean
  username: string | null
  avatarUrl?: string
  /** Current streak (0 when the last set was before yesterday). */
  streak: number
  bestStreak: number
  sets: number
  perfects: number
  subscribed: boolean
}

export type DishStats = {
  /** Players who set this dish. */
  growers: number
  perfects: number
  /** Players who called start in the last five minutes. */
  growing: number
  /** Buckets: perfect, <1%, <2%, <5%, <10%, 10%+ over perfect. */
  histogram: number[]
  /** First player to find the perfect network, if anyone has. */
  firstPerfect: string | null
  firstPerfectAvatarUrl?: string
}

export type StateRsp = {
  dish: Dish
  /** True when this is today's daily dish (counts for streaks). */
  today: boolean
  me: Me
  stats: DishStats
  /** Yesterday's dish post, for the archive link. */
  prevPostId: string | null
  /** Present when the player already set this dish. */
  result: ResultRsp | null
  /** Replayable daily dishes, newest first. */
  archive: DishArchiveEntry[]
}

export type DishArchiveEntry = {
  number: number
  date: string
  title: string
  postId: string
  medal: Medal | null
  late: boolean
}

export type SetReq = {net: CompactNet; moves: number}

export type BoardRow = {
  name: string
  length: number
  seconds: number
  medal: Medal
  avatarUrl?: string
}

export type LiveMessage = {
  kind: 'set'
  medal: Medal
  rank: number
}

export type LeagueRow = {
  name: string
  points: number
  solveSeconds: number
}

export type League = {
  week: string
  points: number
  rank: number
  total: number
  top: LeagueRow[]
}

export type ResultRsp = {
  result: SetResult
  total: number
  stats: DishStats
  top: BoardRow[]
  /** A sample of other players' networks for the overlay. */
  others: CompactNet[]
  /** The shortest network, revealed only after setting. */
  perfect: {points: Vec[]; edges: [number, number][]}
  me: Me
  share: string
  /** The player's own network as set. */
  mine: CompactNet
  league: League
  commented: boolean
  canComment: boolean
}

export type OkRsp = {ok: true}

export type MakeDishReq = {
  oats: Vec[]
  salt: {x: number; y: number; r: number}[]
  title: string
}
export type MakeDishRsp = {postId: string; url: string; perfect: number}
