import { normalizeText, tokens } from './similarity/text'
import type { DifferenceKind } from '../model/types'

export interface DifferenceResult {
  kind: DifferenceKind
  detail: string
}

/**
 * Classify how two observed values differ.
 *
 * The point of this taxonomy is signal-to-noise. Naive string equality flags
 * about thirteen "conflicts" in the provided dataset, of which eleven are
 * cosmetic -- "HQ - Conference Room B" against "Conference Room B",
 * "NYC Office" against "NYC Office - 12th Floor", "Zoom" against
 * "Zoom - https://zoom.us/j/11223344". Surfacing all of them equally satisfies
 * the letter of "show the user where conflicts exist" while defeating it: the
 * two that matter are lost in the noise.
 *
 * `enrichment` deserves particular attention. A null on one side and a value on
 * the other is not a conflict -- it is the sync service doing its job.
 */
export function classifyDifference(
  a: unknown,
  b: unknown,
  labels: [string, string] = ['CRM', 'Calendar'],
): DifferenceResult {
  const aMissing = a === null || a === undefined || a === ''
  const bMissing = b === null || b === undefined || b === ''

  if (aMissing && bMissing) return { kind: 'equal', detail: 'Neither source recorded a value.' }
  if (aMissing || bMissing) {
    const present = aMissing ? labels[1] : labels[0]
    const absent = aMissing ? labels[0] : labels[1]
    return {
      kind: 'enrichment',
      detail: `${present} supplied a value that ${absent} did not have. This is enrichment, not a conflict.`,
    }
  }

  if (a === b) return { kind: 'equal', detail: 'Both sources recorded the same value.' }

  if (typeof a !== 'string' || typeof b !== 'string') {
    return { kind: 'contradiction', detail: `${labels[0]} and ${labels[1]} recorded different values.` }
  }

  const normA = normalizeText(a)
  const normB = normalizeText(b)
  if (normA === normB) {
    return { kind: 'formatting', detail: 'The values differ only in formatting.' }
  }

  if (normA.startsWith(normB) || normB.startsWith(normA) || normA.includes(normB) || normB.includes(normA)) {
    const moreSpecific = normA.length > normB.length ? labels[0] : labels[1]
    return {
      kind: 'refinement',
      detail: `${moreSpecific} recorded a more specific version of the same value.`,
    }
  }

  // "The Palm - DC" vs "The Palm Restaurant": neither contains the other, but
  // they clearly name the same venue. A strict containment test would call this
  // a contradiction and badge the Fund VII closing dinner as critical.
  const tokensA = tokens(a)
  const tokensB = tokens(b)
  const shared = tokensA.filter((t) => tokensB.includes(t)).length
  const overlap = shared / Math.min(tokensA.length, tokensB.length)
  if (overlap >= 0.5) {
    return {
      kind: 'formatting',
      detail: `The values share ${(overlap * 100).toFixed(0)}% of their tokens and appear to name the same thing.`,
    }
  }

  return {
    kind: 'contradiction',
    detail: `${labels[0]} recorded "${a}" while ${labels[1]} recorded "${b}".`,
  }
}
