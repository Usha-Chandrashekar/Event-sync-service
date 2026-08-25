import { CORPORATE_SUFFIXES } from '../config'
import { tokens } from './text'

export interface OrganizationSimilarityResult {
  similarity: number | null
  detail: string
}

/**
 * Compare a company name against an email domain.
 *
 * This is a DATASET-SCOPED HEURISTIC, not general organization entity
 * resolution, and the README says so plainly. It strips corporate suffixes and
 * asks whether a leading distinctive token prefixes the domain label. That
 * covers all nine company/domain pairs this dataset exercises:
 *
 *   Atlas Ventures        -> atlasvc.com
 *   Meridian Capital      -> meridiancap.com
 *   Summit Advisors       -> summitadv.com
 *   Crestview Holdings    -> crestviewhold.com
 *   Pinnacle Group        -> pinnaclegp.com
 *   Horizon Wealth ...    -> horizonwp.com
 *   Granite Point Capital -> granitepointcap.com
 *   Evergreen Capital     -> evergreencap.com
 *   Redwood Institutional -> redwoodinst.com
 *
 * Note what it does NOT do: it never runs in the other direction. There is no
 * rule that recovers "gp", "vc", "hold", "wp" or "inst" from a company name, so
 * synthesizing an address from a name is not merely epistemically unsound here,
 * it is mechanically impossible. Legal suffixes, abbreviations and multi-word
 * names will break the prefix test in general; the trace exposes the comparison
 * so a reader can see exactly what was matched on.
 */
export function organizationSimilarity(
  companyName: string | null | undefined,
  domainOrOrg: string | null | undefined,
): OrganizationSimilarityResult {
  if (!companyName || !domainOrOrg) {
    return { similarity: null, detail: 'Organization missing on one side; not applicable.' }
  }

  const label = domainOrOrg.split('@').pop()!.split('.')[0].toLowerCase()
  const nameTokens = tokens(companyName).filter((t) => !CORPORATE_SUFFIXES.includes(t))
  const distinctive = nameTokens.length > 0 ? nameTokens : tokens(companyName)

  if (distinctive.length === 0) {
    return { similarity: null, detail: 'Company name had no distinctive tokens; not applicable.' }
  }

  const joined = distinctive.join('')
  if (label === joined) {
    return { similarity: 1, detail: `Organization "${companyName}" matches domain label "${label}" exactly.` }
  }

  const lead = distinctive[0]
  if (lead.length >= 4 && label.startsWith(lead)) {
    return {
      similarity: 0.8,
      detail: `Normalized organization token "${lead}" prefixes domain label "${label}".`,
    }
  }
  if (label.length >= 4 && joined.startsWith(label)) {
    return {
      similarity: 0.8,
      detail: `Domain label "${label}" prefixes normalized organization "${joined}".`,
    }
  }

  return {
    similarity: 0,
    detail: `Organization "${companyName}" does not correspond to domain label "${label}".`,
  }
}
