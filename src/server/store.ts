/**
 * Storage interface: exactly the subset of Devvit's Redis client the game
 * uses, so the real `redis` object fits it as-is and tests and the local
 * harness can use the in-memory version below.
 */
import type {RedisClient} from '@devvit/web/server'

export type Store = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'expire'
  | 'hGet'
  | 'hSet'
  | 'hSetNX'
  | 'hGetAll'
  | 'hIncrBy'
  | 'zAdd'
  | 'zRange'
  | 'zRank'
  | 'zCard'
  | 'zScore'
  | 'zRem'
  | 'zRemRangeByScore'
>

type Entry = {
  value: string | Map<string, string> | Map<string, number>
  expiresAt?: number
}

/** In-memory Store for tests and `npm run local`. Not for production. */
export class MemoryStore implements Store {
  #data = new Map<string, Entry>()
  #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  #live(key: string): Entry | undefined {
    const e = this.#data.get(key)
    if (e?.expiresAt !== undefined && e.expiresAt <= this.#now()) {
      this.#data.delete(key)
      return undefined
    }
    return e
  }

  #hash(key: string, create: boolean): Map<string, string> | undefined {
    const e = this.#live(key)
    if (e) {
      if (!(e.value instanceof Map)) throw Error(`WRONGTYPE ${key}`)
      return e.value as Map<string, string>
    }
    if (!create) return undefined
    const m = new Map<string, string>()
    this.#data.set(key, {value: m})
    return m
  }

  #zset(key: string, create: boolean): Map<string, number> | undefined {
    return this.#hash(key, create) as unknown as Map<string, number> | undefined
  }

  async get(key: string): Promise<string | undefined> {
    const e = this.#live(key)
    if (!e) return undefined
    if (typeof e.value !== 'string') throw Error(`WRONGTYPE ${key}`)
    return e.value
  }

  async set(
    key: string,
    value: string,
    options?: {nx?: boolean; xx?: boolean; expiration?: Date},
  ): Promise<string> {
    const exists = this.#live(key) !== undefined
    if (options?.nx && exists) return ''
    if (options?.xx && !exists) return ''
    const entry: Entry = {value}
    if (options?.expiration) entry.expiresAt = options.expiration.getTime()
    this.#data.set(key, entry)
    return 'OK'
  }

  async del(...keys: string[]): Promise<void> {
    for (const k of keys) this.#data.delete(k)
  }

  async expire(key: string, seconds: number): Promise<void> {
    const e = this.#live(key)
    if (e) e.expiresAt = this.#now() + seconds * 1000
  }

  async hGet(key: string, field: string): Promise<string | undefined> {
    return this.#hash(key, false)?.get(field)
  }

  async hSet(
    key: string,
    fieldValues: {[field: string]: string},
  ): Promise<number> {
    const h = this.#hash(key, true) as Map<string, string>
    let added = 0
    for (const [f, v] of Object.entries(fieldValues)) {
      if (!h.has(f)) added++
      h.set(f, v)
    }
    return added
  }

  async hSetNX(key: string, field: string, value: string): Promise<number> {
    const h = this.#hash(key, true) as Map<string, string>
    if (h.has(field)) return 0
    h.set(field, value)
    return 1
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.#hash(key, false) ?? [])
  }

  async hIncrBy(key: string, field: string, value: number): Promise<number> {
    const h = this.#hash(key, true) as Map<string, string>
    const next = Number(h.get(field) ?? 0) + value
    h.set(field, String(next))
    return next
  }

  async zAdd(
    key: string,
    ...members: {member: string; score: number}[]
  ): Promise<number> {
    const z = this.#zset(key, true) as Map<string, number>
    let added = 0
    for (const {member, score} of members) {
      if (!z.has(member)) added++
      z.set(member, score)
    }
    return added
  }

  #sorted(key: string): {member: string; score: number}[] {
    const z = this.#zset(key, false)
    if (!z) return []
    return [...z.entries()]
      .map(([member, score]) => ({member, score}))
      .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : 1))
  }

  async zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: {by: 'score' | 'lex' | 'rank'; reverse?: boolean},
  ): Promise<{member: string; score: number}[]> {
    if (options && options.by !== 'rank')
      throw Error('MemoryStore: only rank ranges')
    let list = this.#sorted(key)
    if (options?.reverse) list = list.reverse()
    const n = list.length
    let s = Number(start)
    let e = Number(stop)
    if (s < 0) s += n
    if (e < 0) e += n
    return list.slice(Math.max(0, s), Math.min(n - 1, e) + 1)
  }

  async zRank(key: string, member: string): Promise<number | undefined> {
    const i = this.#sorted(key).findIndex(x => x.member === member)
    return i < 0 ? undefined : i
  }

  async zCard(key: string): Promise<number> {
    return this.#zset(key, false)?.size ?? 0
  }

  async zScore(key: string, member: string): Promise<number | undefined> {
    return this.#zset(key, false)?.get(member)
  }

  async zRem(key: string, members: string[]): Promise<number> {
    const z = this.#zset(key, false)
    if (!z) return 0
    let removed = 0
    for (const member of members) if (z.delete(member)) removed++
    return removed
  }

  async zRemRangeByScore(
    key: string,
    min: number,
    max: number,
  ): Promise<number> {
    const z = this.#zset(key, false)
    if (!z) return 0
    let removed = 0
    for (const [member, score] of z) {
      if (score >= min && score <= max && z.delete(member)) removed++
    }
    return removed
  }
}
