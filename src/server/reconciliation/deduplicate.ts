import {
  BLOCKING_WINDOW_DAYS,
  DUPLICATE_COLLAPSE_THRESHOLD,
  DUPLICATE_SUSPICION_THRESHOLD,
} from './config'
import { scoreDuplicateCandidate } from './scoring/duplicate'
import { withinBlockingWindow } from './blocking'
import type { NormalizedRecord, SourceRelationship } from '../model/types'

export type DedupeDecision =
  | { status: 'distinct' }
  | {
      status: 'duplicate'
      confidence: number
      canonicalRecordId: string
      mergedRecordIds: string[]
    }
  | { status: 'possible_duplicate'; confidence: number; relatedRecordIds: string[] }

export interface DedupeResult {
  /** Records that survive into cross-source matching. */
  records: NormalizedRecord[]
  /** Relationships to attach to every meeting the related records end up in. */
  relationships: SourceRelationship[]
  decisions: { pair: [string, string]; decision: DedupeDecision }[]
}

/**
 * Within-source deduplication -- deliberately conservative and non-destructive.
 *
 * Detection is separated from destruction. Collapsing a record is irreversible,
 * so it demands more evidence than merely asserting that two records from
 * different systems describe the same meeting. Anything short of that is
 * recorded as `possible_duplicate` and both records survive; the ambiguity is
 * then resolved by 1:1 assignment downstream, where the loser is preserved as
 * an alternative rather than deleted.
 *
 * CAL-A5 / CAL-A6 land here. Same organizer and day, but thirty minutes apart,
 * different titles, and different attendee sets -- A6 adds Sandra Mills, whom
 * the CRM note independently predicts ("Kevin may bring CIO"). That is not
 * enough to destroy a record.
 *
 * CAL-A3 / CAL-A18 must NOT collapse: identical title, attendees and time of
 * day, a week apart, `is_recurring: true`. Keying on the absolute instant
 * rather than title-plus-time-of-day is what keeps a legitimate recurring
 * series intact.
 */
export function deduplicateWithinSource(records: NormalizedRecord[]): DedupeResult {
  const relationships: SourceRelationship[] = []
  const decisions: { pair: [string, string]; decision: DedupeDecision }[] = []
  const collapsed = new Set<string>()

  for (let i = 0; i < records.length; i += 1) {
    for (let j = i + 1; j < records.length; j += 1) {
      const a = records[i]
      const b = records[j]
      if (collapsed.has(a.recordId) || collapsed.has(b.recordId)) continue
      if (!withinBlockingWindow(a, b, BLOCKING_WINDOW_DAYS)) continue

      // A recurring series repeats title, attendees and time of day by design.
      // Only an overlapping instant makes two of its occurrences suspicious.
      if (a.start.localDate !== b.start.localDate) continue

      const evidence = scoreDuplicateCandidate(a, b)

      if (evidence.confidence >= DUPLICATE_COLLAPSE_THRESHOLD) {
        const [canonical, merged] = pickCanonical(a, b)
        collapsed.add(merged.recordId)
        const decision: DedupeDecision = {
          status: 'duplicate',
          confidence: evidence.confidence,
          canonicalRecordId: canonical.recordId,
          mergedRecordIds: [merged.recordId],
        }
        decisions.push({ pair: [a.recordId, b.recordId], decision })
        relationships.push({
          kind: 'possible_within_source_duplicate',
          source: a.source,
          recordIds: [a.recordId, b.recordId],
          confidence: evidence.confidence,
          signals: evidence.signals,
          detail: `${merged.recordId} collapsed into ${canonical.recordId} at ${(evidence.confidence * 100).toFixed(0)}% confidence.`,
        })
        continue
      }

      if (evidence.confidence >= DUPLICATE_SUSPICION_THRESHOLD) {
        const decision: DedupeDecision = {
          status: 'possible_duplicate',
          confidence: evidence.confidence,
          relatedRecordIds: [a.recordId, b.recordId],
        }
        decisions.push({ pair: [a.recordId, b.recordId], decision })
        relationships.push({
          kind: 'possible_within_source_duplicate',
          source: a.source,
          recordIds: [a.recordId, b.recordId],
          confidence: evidence.confidence,
          signals: evidence.signals,
          detail:
            `${a.recordId} and ${b.recordId} may describe the same meeting ` +
            `(${(evidence.confidence * 100).toFixed(0)}% confidence), but the evidence is not strong ` +
            `enough to collapse them. Both records are preserved.`,
        })
        continue
      }

      decisions.push({ pair: [a.recordId, b.recordId], decision: { status: 'distinct' } })
    }
  }

  return {
    records: records.filter((r) => !collapsed.has(r.recordId)),
    relationships,
    decisions,
  }
}

/** Prefer the earlier-created record, which is the one the system saw first. */
function pickCanonical(
  a: NormalizedRecord,
  b: NormalizedRecord,
): [NormalizedRecord, NormalizedRecord] {
  if (!a.createdAt) return [b, a]
  if (!b.createdAt) return [a, b]
  return a.createdAt <= b.createdAt ? [a, b] : [b, a]
}
