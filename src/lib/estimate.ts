import type { Quality } from './config'

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

/** "about 2 h 30 min" style, in numbers only so it works in every language. */
export function formatDuration(seconds: number): { h: number; m: number } {
  const total = Math.max(1, Math.round(seconds / 60))
  return { h: Math.floor(total / 60), m: total % 60 }
}

/**
 * Rough speed guesses, in "seconds of movie per second of waiting", used ONLY before a
 * run starts (the confirm dialog). During a run the real, measured speed is used.
 * These are estimates, not benchmarks: they vary a lot between computers.
 */
export const GUESSED_SPEED: Record<'webgpu' | 'wasm', Record<Quality, number>> = {
  webgpu: { fast: 12, better: 5 },
  wasm: { fast: 1.5, better: 0.5 },
}

export function guessSeconds(movieSeconds: number, device: 'webgpu' | 'wasm', quality: Quality, translating: boolean): number {
  const base = movieSeconds / GUESSED_SPEED[device][quality]
  // NLLB translation (always WASM) adds roughly a third on top
  return translating ? base * 1.35 : base
}

/** Remaining seconds from the measured speed; null until there is something to measure. */
export function estimateRemaining(movieDone: number, movieTotal: number, wallSeconds: number): number | null {
  if (movieDone <= 0 || wallSeconds <= 0.5) return null
  const speed = movieDone / wallSeconds
  return Math.max(0, (movieTotal - movieDone) / speed)
}
