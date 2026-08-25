import { contentTokens, jaccard } from './text'

export interface TitleSimilarityResult {
  similarity: number | null
  detail: string
}

/**
 * Expand an initialism against the other title's word initials.
 *
 * Without this, "QBR" / "Quarterly Business Review" and "LPAC Prep" /
 * "LP Advisory Committee Prep" both score zero, and the title weight is noise
 * on exactly the records that need it most -- the internal meetings, where the
 * client signal is unavailable.
 */
function expandInitialisms(source: string[], reference: string[]): string[] {
  const initials = reference.map((t) => t[0]).join('')
  return source.flatMap((token) => {
    if (token.length < 2 || token.length > 5) return [token]
    const index = initials.indexOf(token)
    if (index === -1) return [token]
    return reference.slice(index, index + token.length)
  })
}

export function titleSimilarity(a: string | null, b: string | null): TitleSimilarityResult {
  if (!a || !b) {
    return { similarity: null, detail: 'One or both records have no title; the title signal is not applicable.' }
  }

  const rawA = contentTokens(a)
  const rawB = contentTokens(b)
  if (rawA.length === 0 || rawB.length === 0) {
    return { similarity: null, detail: 'A title contained no comparable tokens.' }
  }

  const direct = jaccard(rawA, rawB)
  const expanded = Math.max(
    jaccard(expandInitialisms(rawA, rawB), rawB),
    jaccard(rawA, expandInitialisms(rawB, rawA)),
  )
  const similarity = Math.max(direct, expanded)

  const detail =
    expanded > direct
      ? `Titles "${a}" and "${b}" overlap at ${(similarity * 100).toFixed(0)}% after initialism expansion.`
      : `Titles "${a}" and "${b}" share ${(similarity * 100).toFixed(0)}% of their content words.`

  return { similarity, detail }
}
