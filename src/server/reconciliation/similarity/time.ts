import type { NormalizedInstant } from '../../model/types'

export interface TimeSimilarityResult {
  /** null means "not applicable" -- one side has no time at all. */
  similarity: number | null
  deltaMinutes: number | null
  detail: string
}

/**
 * Graded decay rather than a binary window.
 *
 * A binary "within 15 minutes" gate treats a two-hour drift and a two-day drift
 * identically, which throws away the most useful thing the timestamps are
 * telling us. Graded decay lets a same-day-but-shifted pair score as what it is:
 * real but weaker evidence.
 */
export function timeSimilarity(a: NormalizedInstant, b: NormalizedInstant): TimeSimilarityResult {
  if (!a.hasTime || !b.hasTime || !a.instant || !b.instant) {
    const missing = !a.hasTime || !a.instant ? 'first' : 'second'
    return {
      similarity: null,
      deltaMinutes: null,
      detail: `No time recorded on the ${missing} record; the time signal is not applicable.`,
    }
  }

  const deltaMs = Math.abs(new Date(a.instant).getTime() - new Date(b.instant).getTime())
  const deltaMinutes = Math.round(deltaMs / 60000)
  const sameDay = a.localDate === b.localDate

  let similarity: number
  if (deltaMinutes === 0) similarity = 1
  else if (deltaMinutes <= 15) similarity = 0.9
  else if (sameDay && deltaMinutes <= 120) similarity = 0.4
  else if (sameDay) similarity = 0.2
  else similarity = 0

  const detail =
    deltaMinutes === 0
      ? 'Start times are identical.'
      : `Start times differ by ${deltaMinutes} min${sameDay ? ' on the same day' : ' across different days'}.`

  return { similarity, deltaMinutes, detail }
}
