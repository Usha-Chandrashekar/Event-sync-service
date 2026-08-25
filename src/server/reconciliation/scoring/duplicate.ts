import { DUPLICATE_WEIGHTS } from '../config'
import { participantSimilarity } from '../similarity/participant'
import { timeSimilarity } from '../similarity/time'
import { titleSimilarity } from '../similarity/title'
import { combineSignals } from './evidence'
import type { MatchEvidence, MatchSignal, NormalizedRecord } from '../../model/types'

/**
 * Score two records from the SAME source as duplicate candidates.
 *
 * Separate from the cross-source scorer on purpose. Two records from one system
 * share a client and an owner by construction, so those signals carry no
 * discriminating information here -- forcing a single shared scorer would drag
 * dead weight into the calculation. What is shared is the similarity
 * primitives, which is the part that should be.
 */
export function scoreDuplicateCandidate(a: NormalizedRecord, b: NormalizedRecord): MatchEvidence {
  const time = timeSimilarity(a.start, b.start)
  const participants = participantSimilarity(a.participants, b.participants, ['first-record', 'second-record'])
  const title = titleSimilarity(a.title, b.title)

  const signals: MatchSignal[] = [
    { name: 'time', weight: DUPLICATE_WEIGHTS.time, similarity: time.similarity, detail: time.detail },
    {
      name: 'participants',
      weight: DUPLICATE_WEIGHTS.participants,
      similarity: participants.similarity,
      detail: participants.detail,
    },
    { name: 'title', weight: DUPLICATE_WEIGHTS.title, similarity: title.similarity, detail: title.detail },
  ]

  return combineSignals(signals)
}
