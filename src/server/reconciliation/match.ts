import { AMBIGUOUS_ALTERNATIVE_MARGIN, BLOCKING_WINDOW_DAYS, REVIEW_THRESHOLD } from './config'
import { withinBlockingWindow } from './blocking'
import { classifyMatch, type Decision } from './classify'
import { scoreCrossSourceCandidate } from './scoring/crossSource'
import { timeSimilarity } from './similarity/time'
import type {
  MatchCandidate,
  MatchEvidence,
  NormalizedRecord,
  ReviewReason,
} from '../model/types'

export interface Pairing {
  crm: NormalizedRecord
  calendar: NormalizedRecord
  evidence: MatchEvidence
  decision: Decision
  deltaMinutes: number | null
  /**
   * Other records that also cleared the review threshold for one side of this
   * pairing. These are REFERENCES, not assignments -- they are not consumed and
   * remain eligible to appear as their own source-only meetings.
   */
  alternatives: MatchCandidate[]
}

export interface MatchResult {
  pairings: Pairing[]
  unmatchedCrm: NormalizedRecord[]
  unmatchedCalendar: NormalizedRecord[]
}

interface ScoredPair {
  crm: NormalizedRecord
  calendar: NormalizedRecord
  evidence: MatchEvidence
  decision: Decision
  deltaMinutes: number | null
}

/**
 * Greedy 1:1 assignment.
 *
 * Every candidate pair above the review threshold is scored, sorted by
 * confidence, and consumed top-down. Optimal assignment (Hungarian) would be a
 * ~30-line addition and completes instantly at this size, but greedy plus an
 * explicit record of the runners-up is the honest amount of machinery for 440
 * candidate pairs. The README notes where optimal assignment would earn its
 * place.
 *
 * INVARIANT: every source record is consumed by at most one assignment. An
 * alternative is a reference, not an assignment, so it stays unconsumed and
 * still surfaces as its own source-only meeting. Implementing "appears as an
 * alternative and disappears from the output" would be a silent destructive
 * merge -- exactly what conservative dedupe was meant to avoid.
 */
export function matchAcrossSources(
  crmRecords: NormalizedRecord[],
  calendarRecords: NormalizedRecord[],
): MatchResult {
  const scored: ScoredPair[] = []

  for (const crm of crmRecords) {
    for (const calendar of calendarRecords) {
      if (!withinBlockingWindow(crm, calendar, BLOCKING_WINDOW_DAYS)) continue

      const evidence = scoreCrossSourceCandidate(crm, calendar)
      const { deltaMinutes } = timeSimilarity(crm.start, calendar.start)
      const decision = classifyMatch(evidence, deltaMinutes)
      if (decision.status === 'unmatched') continue

      scored.push({ crm, calendar, evidence, decision, deltaMinutes })
    }
  }

  scored.sort((a, b) => b.evidence.confidence - a.evidence.confidence)

  const consumedCrm = new Set<string>()
  const consumedCalendar = new Set<string>()
  const pairings: Pairing[] = []

  for (const pair of scored) {
    if (consumedCrm.has(pair.crm.recordId) || consumedCalendar.has(pair.calendar.recordId)) continue

    consumedCrm.add(pair.crm.recordId)
    consumedCalendar.add(pair.calendar.recordId)

    const alternatives = collectAlternatives(scored, pair)
    const reviewReasons: ReviewReason[] = [...pair.decision.reviewReasons]

    // Every runner-up above the review threshold is RECORDED, but only a close
    // one forces review. A second candidate 0.23 behind the winner is a clear
    // decision that happened to have a runner-up; a second candidate inside the
    // margin means 1:1 assignment broke a near-tie, which a human should see.
    const contested = alternatives.filter(
      (a) => pair.evidence.confidence - a.confidence <= AMBIGUOUS_ALTERNATIVE_MARGIN,
    )
    if (contested.length > 0) {
      reviewReasons.push({
        kind: 'multiple_viable_candidates',
        candidateIds: contested.map((a) => a.recordId),
        detail:
          `${contested.map((a) => `${a.recordId} (${(a.confidence * 100).toFixed(0)}%)`).join(', ')} scored ` +
          `within ${(AMBIGUOUS_ALTERNATIVE_MARGIN * 100).toFixed(0)} points of the chosen assignment. ` +
          `1:1 assignment picked a winner, but the choice was close enough to warrant review.`,
      })
    }

    pairings.push({
      crm: pair.crm,
      calendar: pair.calendar,
      evidence: pair.evidence,
      decision:
        reviewReasons.length > 0
          ? { status: 'needs_review', reviewReasons }
          : { status: 'matched', reviewReasons: [] },
      deltaMinutes: pair.deltaMinutes,
      alternatives,
    })
  }

  return {
    pairings,
    unmatchedCrm: crmRecords.filter((r) => !consumedCrm.has(r.recordId)),
    unmatchedCalendar: calendarRecords.filter((r) => !consumedCalendar.has(r.recordId)),
  }
}

/** Runners-up for either side of a chosen pairing, above the review threshold. */
function collectAlternatives(scored: ScoredPair[], chosen: ScoredPair): MatchCandidate[] {
  const alternatives: MatchCandidate[] = []

  for (const other of scored) {
    if (other === chosen) continue
    if (other.evidence.confidence < REVIEW_THRESHOLD) continue

    if (other.crm.recordId === chosen.crm.recordId) {
      alternatives.push({
        source: 'calendar',
        recordId: other.calendar.recordId,
        confidence: other.evidence.confidence,
        reason: 'Also exceeded the cross-source match threshold for this CRM record.',
      })
    } else if (other.calendar.recordId === chosen.calendar.recordId) {
      alternatives.push({
        source: 'crm',
        recordId: other.crm.recordId,
        confidence: other.evidence.confidence,
        reason: 'Also exceeded the cross-source match threshold for this calendar record.',
      })
    }
  }

  return alternatives.sort((a, b) => b.confidence - a.confidence)
}
