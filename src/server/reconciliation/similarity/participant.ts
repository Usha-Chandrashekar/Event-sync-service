import type { ParticipantIdentity } from '../../model/types'
import { organizationSimilarity } from './organization'
import { tokens } from './text'

export interface ParticipantSimilarityResult {
  similarity: number | null
  compared: number
  leftCount: number
  rightCount: number
  detail: string
}

const IDENTITY_MATCH_THRESHOLD = 0.7

/**
 * Compare two participant identities that may be described differently.
 *
 * The safe direction only: an email's local part reduces to name tokens, which
 * are compared against an observed name. We never run this backwards to
 * manufacture an address the source never held.
 */
export function identitySimilarity(a: ParticipantIdentity, b: ParticipantIdentity): number {
  if (a.email && b.email) return a.email.toLowerCase() === b.email.toLowerCase() ? 1 : 0

  const withEmail = a.email ? a : b.email ? b : null
  const withName = a.name ? a : b.name ? b : null
  if (!withEmail || !withName || withEmail === withName) {
    if (a.name && b.name) {
      const nameMatch = tokens(a.name).join(' ') === tokens(b.name).join(' ')
      return nameMatch ? 1 : 0
    }
    return 0
  }

  const localPart = withEmail.email!.split('@')[0]
  const emailTokens = new Set(tokens(localPart.replace(/[._-]+/g, ' ')))
  const nameTokens = tokens(withName.name!)
  if (nameTokens.length === 0 || emailTokens.size === 0) return 0

  const overlap = nameTokens.filter((t) => emailTokens.has(t)).length
  const nameScore = overlap / nameTokens.length

  const org = organizationSimilarity(withName.organization, withEmail.organization ?? withEmail.email)
  if (org.similarity === null) return nameScore
  return Math.min(1, nameScore * 0.8 + org.similarity * 0.2)
}

/**
 * Overlap coefficient, |A n B| / min(|A|,|B|) -- NOT Jaccard.
 *
 * The CRM has no attendee field at all. On an internal meeting it knows one
 * person (the relationship owner) while the calendar lists four. Jaccard scores
 * that 0.25 and would slide every internal meeting into needs_review; the
 * overlap coefficient scores it 1.0, which is the correct reading, because a
 * person's absence from the CRM side is not evidence of absence. Same reasoning
 * as the null-aware denominator, applied to set-valued fields.
 *
 * But 1.0 here is a WEAKER claim than 1.0 on two four-person sets: it means
 * "everything the sparse source knew was consistent", not "the sets match".
 * The result is therefore asymmetric on purpose -- `compared`, `leftCount` and
 * `rightCount` travel with the score so no reader mistakes it for set equality.
 */
export function participantSimilarity(
  left: ParticipantIdentity[],
  right: ParticipantIdentity[],
  labels: [string, string] = ['CRM-known', 'calendar'],
): ParticipantSimilarityResult {
  if (left.length === 0 || right.length === 0) {
    return {
      similarity: null,
      compared: 0,
      leftCount: left.length,
      rightCount: right.length,
      detail: 'One side records no participants; the participant signal is not applicable.',
    }
  }

  const consumed = new Set<number>()
  let matched = 0
  for (const a of left) {
    let bestIndex = -1
    let best = 0
    right.forEach((b, index) => {
      if (consumed.has(index)) return
      const score = identitySimilarity(a, b)
      if (score > best) {
        best = score
        bestIndex = index
      }
    })
    if (best >= IDENTITY_MATCH_THRESHOLD && bestIndex !== -1) {
      consumed.add(bestIndex)
      matched += 1
    }
  }

  const denominator = Math.min(left.length, right.length)
  const similarity = matched / denominator

  return {
    similarity,
    compared: denominator,
    leftCount: left.length,
    rightCount: right.length,
    detail: `${matched} of ${denominator} ${labels[0]} participants appear among ${right.length} ${labels[1]} participants.`,
  }
}

/**
 * Does the CRM's relationship owner appear on this calendar entry, and how?
 *
 * Comparing `relationship_owner` against `organizer` alone is too blunt. They
 * describe different things: the CRM's owner owns the client relationship,
 * while the calendar's organizer merely sent the invite. CAL-A14 is organized
 * by Priya Sharma -- its own description says "Priya coordinating logistics" --
 * while Sarah Chen, the relationship owner, attends. Scoring that zero would
 * treat "someone else sent the invite" as evidence AGAINST the two records
 * describing the same meeting, which is weak reasoning dressed up as strong.
 *
 * Three-way instead: organized by the owner is the strongest reading, attended
 * by the owner still supports identity, and absent entirely is the only case
 * that genuinely counts against it.
 */
export function ownerSimilarity(
  crmOwner: string | null,
  calendarOrganizer: string | null,
  calendarParticipants: ParticipantIdentity[] = [],
): { similarity: number | null; detail: string } {
  if (!crmOwner || (!calendarOrganizer && calendarParticipants.length === 0)) {
    return { similarity: null, detail: 'Owner or organizer missing; the owner signal is not applicable.' }
  }

  const owner: ParticipantIdentity = { name: crmOwner, role: 'owner' }

  if (calendarOrganizer) {
    const asIdentity: ParticipantIdentity = calendarOrganizer.includes('@')
      ? { email: calendarOrganizer, role: 'owner' }
      : { name: calendarOrganizer, role: 'owner' }
    if (identitySimilarity(owner, asIdentity) >= IDENTITY_MATCH_THRESHOLD) {
      return {
        similarity: 1,
        detail: `Relationship owner "${crmOwner}" organized the calendar event.`,
      }
    }
  }

  const attends = calendarParticipants.some(
    (p) => identitySimilarity(owner, p) >= IDENTITY_MATCH_THRESHOLD,
  )
  if (attends) {
    return {
      similarity: 0.7,
      detail:
        `Relationship owner "${crmOwner}" attends the calendar event but did not organize it ` +
        `(organizer: "${calendarOrganizer ?? 'unknown'}").`,
    }
  }

  return {
    similarity: 0,
    detail: `Relationship owner "${crmOwner}" does not appear on the calendar event at all.`,
  }
}
