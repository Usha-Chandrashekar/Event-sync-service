import type { MatchEvidence, MatchSignal } from '../../model/types'

/**
 * Combine weighted signals into confidence and coverage.
 *
 * A signal whose similarity is null is excluded from BOTH the numerator and the
 * denominator. Absent evidence must not be scored as though it were
 * contradicting evidence: a record with no recorded meeting time is not a
 * record whose time disagrees.
 *
 * That null-awareness is what makes coverage necessary. Dividing by only the
 * applicable weight means a record with one surviving signal can reach
 * confidence 1.00 -- a weighted average over one signal is not a weighted
 * average, it is that signal wearing a costume. Coverage reports how much
 * evidence existed at all, and the classifier refuses to auto-match below a
 * floor. The two numbers answer different questions and are always published
 * together.
 */
export function combineSignals(signals: MatchSignal[]): MatchEvidence {
  const totalWeight = signals.reduce((sum, s) => sum + s.weight, 0)
  const applicable = signals.filter((s) => s.similarity !== null)
  const applicableWeight = applicable.reduce((sum, s) => sum + s.weight, 0)

  if (applicableWeight === 0) {
    return { confidence: 0, coverage: 0, signals }
  }

  const agreement = applicable.reduce((sum, s) => sum + s.weight * (s.similarity ?? 0), 0)

  return {
    confidence: round(agreement / applicableWeight),
    coverage: round(applicableWeight / totalWeight),
    signals,
  }
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000
}
