import type { NormalizedRecord } from '../model/types'

/**
 * Candidate blocking: only records within a day of each other are compared.
 *
 * At 20x22 records this is a clarity measure, not a performance one -- 440
 * comparisons would be free. It keeps the candidate set explainable and is the
 * seam where a real system would swap in a proper blocking index.
 */
export function withinBlockingWindow(
  a: NormalizedRecord,
  b: NormalizedRecord,
  windowDays: number,
): boolean {
  if (!a.start.localDate || !b.start.localDate) return false
  const dayA = Date.parse(`${a.start.localDate}T00:00:00Z`)
  const dayB = Date.parse(`${b.start.localDate}T00:00:00Z`)
  return Math.abs(dayA - dayB) <= windowDays * 86400000
}
