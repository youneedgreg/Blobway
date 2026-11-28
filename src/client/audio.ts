/**
 * Tiny synthesised sounds (no audio files) and short vibrations. Nothing plays
 * before the player touches the game; the Sound button turns both off; sound
 * stops when the tab hides.
 */
const KEY = 'bw:muted'
let ctx: AudioContext | undefined
let muted = readMuted()

function readMuted(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function isMuted(): boolean {
  return muted
}

export function setMuted(m: boolean): void {
  muted = m
  try {
    localStorage.setItem(KEY, m ? '1' : '0')
  } catch {
    // storage unavailable: keep the in-memory setting
  }
}

/** Call from a user gesture. */
export function unlockAudio(): void {
  if (ctx || muted) return
  try {
    ctx = new AudioContext()
  } catch {
    ctx = undefined
  }
}

document.addEventListener('visibilitychange', () => {
  if (!ctx) return
  if (document.hidden) void ctx.suspend()
  else void ctx.resume()
})

function tone(
  freq: number,
  to: number,
  dur: number,
  type: OscillatorType,
  gain: number,
): void {
  if (!ctx || muted) return
  const t = ctx.currentTime
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + dur)
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

function squelch(): void {
  if (!ctx || muted) return
  const t = ctx.currentTime
  const len = Math.floor(ctx.sampleRate * 0.14)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++)
    data[i] = (Math.random() * 2 - 1) * (1 - i / len)
  const src = ctx.createBufferSource()
  src.buffer = buf
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(700, t)
  filter.frequency.exponentialRampToValueAtTime(160, t + 0.14)
  const g = ctx.createGain()
  g.gain.value = 0.35
  src.connect(filter).connect(g).connect(ctx.destination)
  src.start(t)
}

/**
 * Vibration where the web view allows it. Android browsers support it; iOS
 * web views have no vibration API, so this does nothing there. Skipped inside
 * a cross-origin frame, where Chrome blocks it and logs a warning.
 */
const topWindow = (() => {
  try {
    return window.self === window.top
  } catch {
    return false
  }
})()

function buzz(pattern: number | number[]): void {
  if (muted || !topWindow || typeof navigator.vibrate !== 'function') return
  try {
    navigator.vibrate(pattern)
  } catch {
    // a web view that refuses vibration: nothing to do
  }
}

export const sfx = {
  grow: () => squelch(),
  fed: () => {
    tone(520, 780, 0.12, 'sine', 0.12)
    buzz(8)
  },
  cut: () => tone(1800, 900, 0.05, 'square', 0.04),
  blocked: () => {
    tone(220, 160, 0.16, 'triangle', 0.1)
    buzz([10, 50, 10])
  },
  perfect: () => {
    tone(660, 660, 0.18, 'sine', 0.12)
    setTimeout(() => tone(990, 990, 0.3, 'sine', 0.1), 140)
    buzz([20, 60, 20, 60, 40])
  },
}
