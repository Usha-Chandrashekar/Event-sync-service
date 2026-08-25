import { CROSS_SOURCE_WEIGHTS } from '../config'
import { identitySimilarity, ownerSimilarity, participantSimilarity } from '../similarity/participant'
import { timeSimilarity } from '../similarity/time'
import { titleSimilarity } from '../similarity/title'
import { combineSignals } from './evidence'
import type { MatchEvidence, MatchSignal, NormalizedRecord } from '../../model/types'

/**
 * Does the CRM's named counterparty appear among the calendar's attendees?
 *
 * The calendar has no client field, so this compares the CRM's client identity
 * against the calendar participant list. It is deliberately distinct from the
 * participant signal: `client` asks whether the specific named counterparty is
 * present, `participants` asks whether the two rooms broadly agree.
 *
 * Not applicable on internal meetings, where the CRM records no client. That is
 * absent evidence, so it drops out of the denominator rather than scoring zero
 * -- otherwise the four internal meetings could never clear the threshold, as
 * their heaviest signal would be permanently unavailable.
 */
function clientSignal(crm: NormalizedRecord, calendar: NormalizedRecord): MatchSignal {
  const weight = CROSS_SOURCE_WEIGHTS.client

  // Keys on the NAMED counterparty. A company alone cannot be matched against a
  // person, and where the CRM declined to name anyone -- an internal meeting, or
  // CRM-1017's "Multiple" placeholder repaired away at the boundary -- that is
  // absent evidence, not a failed match. Scoring it zero would penalise records
  // for a fact the CRM never claimed.
  if (!crm.clientName) {
    return {
      name: 'client',
      weight,
      similarity: null,
      detail: crm.clientCompany
        ? `The CRM records a counterparty organization ("${crm.clientCompany}") but no named individual; the client signal is not applicable.`
        : 'No client recorded in the CRM (internal meeting); the client signal is not applicable.',
    }
  }
  if (calendar.participants.length === 0) {
    return {
      name: 'client',
      weight,
      similarity: null,
      detail: 'Calendar record lists no attendees; the client signal is not applicable.',
    }
  }

  const clientIdentity = {
    name: crm.clientName ?? undefined,
    organization: crm.clientCompany ?? undefined,
    role: 'client' as const,
  }

  let best = 0
  let bestMatch: string | undefined
  for (const participant of calendar.participants) {
    const score = identitySimilarity(clientIdentity, participant)
    if (score > best) {
      best = score
      bestMatch = participant.email ?? participant.name
    }
  }

  const label = crm.clientName ?? crm.clientCompany
  return {
    name: 'client',
    weight,
    similarity: best,
    detail:
      best > 0
        ? `CRM client "${label}" corresponds to calendar attendee "${bestMatch}" (${(best * 100).toFixed(0)}%).`
        : `CRM client "${label}" does not appear among the calendar attendees.`,
  }
}

export function scoreCrossSourceCandidate(
  crm: NormalizedRecord,
  calendar: NormalizedRecord,
): MatchEvidence {
  const time = timeSimilarity(crm.start, calendar.start)
  const participants = participantSimilarity(crm.participants, calendar.participants, [
    'CRM-known',
    'calendar',
  ])
  const owner = ownerSimilarity(crm.owner, calendar.owner, calendar.participants)
  const title = titleSimilarity(crm.title, calendar.title)

  const signals: MatchSignal[] = [
    clientSignal(crm, calendar),
    { name: 'time', weight: CROSS_SOURCE_WEIGHTS.time, similarity: time.similarity, detail: time.detail },
    {
      name: 'participants',
      weight: CROSS_SOURCE_WEIGHTS.participants,
      similarity: participants.similarity,
      detail: participants.detail,
    },
    { name: 'owner', weight: CROSS_SOURCE_WEIGHTS.owner, similarity: owner.similarity, detail: owner.detail },
    { name: 'title', weight: CROSS_SOURCE_WEIGHTS.title, similarity: title.similarity, detail: title.detail },
  ]

  return combineSignals(signals)
}

export { timeSimilarity }
