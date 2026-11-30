/** Shared data shapes. All lengths are millimetres on a 90 mm petri dish. */
import type {Vec} from './geometry.ts'

export type Salt = {x: number; y: number; r: number}

export type DishStyle =
  | 'scatter'
  | 'ring'
  | 'clusters'
  | 'lattice'
  | 'custom'
  | 'map'

/** One day's puzzle. Small enough to live in a post's postData (2 KB). */
export type Dish = {
  v: 1
  /** `d-YYYY-MM-DD` for daily dishes. */
  id: string
  /** UTC date for daily dishes. */
  date: string
  /** 1-based daily number, counted from DISH_EPOCH. */
  number: number
  /** Short human title, e.g. "Ring of seven". */
  title: string
  style: DishStyle
  /** Dish radius in mm. */
  radius: number
  /** Index of the oat the slime starts on. */
  spore: number
  oats: Vec[]
  salt: Salt[]
  /** Length of the shortest possible network (mm, 2 dp). */
  perfect: number
  /** Length when every oat is joined by straight links only (MST, mm). */
  straight: number
  /** Username of the player who made this dish (player-made dishes only). */
  by?: string
  /** Place names drawn beside the oats (real-map days only). */
  labels?: string[]
}

/** A player's slime network. Node 0 is always the spore oat. */
export type NetNode = {x: number; y: number; oat: number}
export type Net = {nodes: NetNode[]; edges: [number, number][]}

/** Wire and storage form of a network: [x, y, oat] per node, oat = -1 for junctions. */
export type CompactNet = {n: [number, number, number][]; e: [number, number][]}

export type Medal = 'perfect' | 'close' | 'grown'

export type SetResult = {
  length: number
  medal: Medal
  /** True when a non-today dish was replayed after its day. */
  late?: boolean
  /** Percent over the perfect length, 1 dp. */
  over: number
  moves: number
  solveSeconds: number
  /** 1-based rank on this dish's board. */
  rank: number
  setAt: number
}
