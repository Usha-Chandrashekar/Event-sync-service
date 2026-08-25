/** Shared text helpers. Deliberately small and boring. */

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function tokens(value: string): string[] {
  const normalized = normalizeText(value)
  return normalized === '' ? [] : normalized.split(' ')
}

const STOP_WORDS = new Set(['the', 'a', 'an', 'and', 'of', 'for', 'with', 're', 'to'])

export function contentTokens(value: string): string[] {
  return tokens(value).filter((t) => !STOP_WORDS.has(t))
}

export function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const setA = new Set(a)
  const setB = new Set(b)
  let intersection = 0
  for (const item of setA) if (setB.has(item)) intersection += 1
  const union = setA.size + setB.size - intersection
  return union === 0 ? 0 : intersection / union
}
