import {
  AUTO_MATCH_THRESHOLD,
  EVIDENCE_REQUIREMENTS,
  HARD_AMBIGUITY_RULES,
  REVIEW_THRESHOLD,
} from './config'
import type { MatchEvidence, ReviewReason } from '../model/types'

export type Decision =
  | { status: 'matched'; reviewReasons: [] }
  | { status: 'needs_review'; reviewReasons: ReviewReason[] }
  | { status: 'unmatched'; reviewReasons: ReviewReason[] }

/**
 * Two conceptually distinct gate families, deliberately kept apart:
 *
 *   EVIDENCE_REQUIREMENTS -- do I know enough to decide?
 *   HARD_AMBIGUITY_RULES  -- does something materially disagree?
 *
 * They can produce the same outcome, but they describe different failure modes,
 * and keeping them separate is what lets the UI say something useful:
 *
 *   confidence 1.00 / coverage 0.30 -> insufficient evidence
 *   confidence 0.79 / coverage 1.00 -> ample evidence, material ambiguity
 */
export function hardAmbiguity(evidence: MatchEvidence, deltaMinutes: number | null): ReviewReason[] {
  const reasons: ReviewReason[] = []

  if (
    deltaMinutes !== null &&
    deltaMinutes >= HARD_AMBIGUITY_RULES.reviewAtOrAboveTimeDifferenceMinutes
  ) {
    reasons.push({
      kind: 'large_time_discrepancy',
      minutes: deltaMinutes,
      detail:
        `Start times differ by ${deltaMinutes} minutes. Strong identity signals are not allowed to ` +
        `outweigh a materially different meeting time, so this pair is held for review.`,
    })
  }

  return reasons
}

/**
 * Confidence answers "how much evidence suggests these records correspond".
 * Status answers "what should the system do with that evidence".
 *
 * They are not the same question. A pair can carry substantial evidence of
 * identity and still be unsafe to merge automatically.
 */
export function classifyMatch(evidence: MatchEvidence, deltaMinutes: number | null): Decision {
  if (evidence.confidence < REVIEW_THRESHOLD) {
    return { status: 'unmatched', reviewReasons: [] }
  }

  const reviewReasons: ReviewReason[] = []

  if (evidence.coverage < EVIDENCE_REQUIREMENTS.minCoverage) {
    reviewReasons.push({
      kind: 'insufficient_coverage',
      coverage: evidence.coverage,
      detail:
        `Only ${(evidence.coverage * 100).toFixed(0)}% of the available evidence weight applied to this ` +
        `pair. Whatever agreement exists rests on too little information to reconcile automatically.`,
    })
  }

  reviewReasons.push(...hardAmbiguity(evidence, deltaMinutes))

  if (reviewReasons.length > 0) {
    return { status: 'needs_review', reviewReasons }
  }

  if (evidence.confidence >= AUTO_MATCH_THRESHOLD) {
    return { status: 'matched', reviewReasons: [] }
  }

  return {
    status: 'needs_review',
    reviewReasons: [
      {
        kind: 'identity_ambiguity',
        detail:
          `Confidence ${(evidence.confidence * 100).toFixed(0)}% clears the review threshold but falls ` +
          `short of the ${(AUTO_MATCH_THRESHOLD * 100).toFixed(0)}% required to reconcile automatically.`,
      },
    ],
  }
}
