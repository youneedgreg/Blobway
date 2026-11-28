/** Medals, ranking keys and the share text. */
import type {Dish, Medal} from './types.ts'

/** Within this of the perfect length counts as perfect (mm). */
export function perfectTolerance(perfect: number): number {
  return Math.max(0.05, perfect * 0.0003)
}

export function medalFor(length: number, perfect: number): Medal {
  if (length <= perfect + perfectTolerance(perfect)) return 'perfect'
  if (length <= perfect * 1.02) return 'close'
  return 'grown'
}

/** Percent over perfect, one decimal, never negative. */
export function overPercent(length: number, perfect: number): number {
  const p = ((length - perfect) / perfect) * 100
  return Math.max(0, Math.round(p * 10) / 10)
}

/**
 * Sorted-set score: shorter networks first, then faster solves.
 * Length in hundredths of a mm times 1e6 plus seconds (capped), well inside 2^53.
 */
export function boardScore(length: number, solveSeconds: number): number {
  const centi = Math.round(length * 100)
  const secs = Math.min(Math.max(0, Math.round(solveSeconds)), 999_999)
  return centi * 1_000_000 + secs
}

export function lengthFromScore(score: number): number {
  return Math.floor(score / 1_000_000) / 100
}

export function formatMM(mm: number): string {
  return `${mm.toFixed(1)} mm`
}

export const MEDAL_LABEL: Record<Medal, string> = {
  perfect: 'Perfect network',
  close: 'Within 2%',
  grown: 'Every oat fed',
}

/** Plain text a player can paste or post. No spoilers: lengths only. */
export function shareText(
  dish: Dish,
  r: {
    length: number
    medal: Medal
    over: number
    moves: number
    streak: number
  },
): string {
  const head = dish.number > 0 ? `Blobway #${dish.number}` : 'Blobway practice'
  const mark = r.medal === 'perfect' ? 'Perfect' : `+${r.over.toFixed(1)}%`
  const streak = r.streak > 1 ? ` · ${r.streak}-day streak` : ''
  return `${head} · ${dish.oats.length} oats\n${mark} · ${formatMM(r.length)} · ${r.moves} moves${streak}`
}
