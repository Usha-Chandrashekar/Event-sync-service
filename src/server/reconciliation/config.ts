/**
 * Every tunable constant in the engine lives here.
 *
 * The README defends the reasoning behind these numbers, not the numbers
 * themselves. They were chosen by running the scorer against the provided
 * dataset and checking that each planted ambiguity lands where a careful human
 * would put it -- not by tuning until a desired match count appeared.
 */

/**
 * All naive timestamps in both files are interpreted in this zone, WITH
 * daylight saving time applied.
 *
 * This matters. US DST began 2025-03-09, so 2025-03-13 is EDT (UTC-4).
 * CAL-A4 is the only Z-suffixed timestamp in either file; at 19:00Z it is
 * 15:00 local, one hour from CRM-1004's stated 14:00. Assuming a fixed -05:00
 * offset would make those records agree exactly -- which is precisely why we
 * do not do it. Normalization should expose what the data says, not normalize
 * toward the answer we hoped to get.
 */
export const ASSUMED_TIME_ZONE = 'America/New_York'

/** Cross-source signal weights. Must sum to 1. */
export const CROSS_SOURCE_WEIGHTS = {
  client: 0.35,
  time: 0.3,
  participants: 0.15,
  owner: 0.1,
  title: 0.1,
} as const

/**
 * Within-source dedupe weights.
 *
 * Deliberately NOT the cross-source weights. Two records from the same source
 * share a client and an owner by construction, so those signals carry no
 * discriminating information here. Sharing the similarity primitives is
 * correct; sharing the scorer would drag dead signals into dedupe.
 */
export const DUPLICATE_WEIGHTS = {
  time: 0.4,
  participants: 0.35,
  title: 0.25,
} as const

/** "Do I know enough to decide?" */
export const EVIDENCE_REQUIREMENTS = {
  minCoverage: 0.5,
}

/**
 * "Does something materially disagree?"
 *
 * Named `reviewAtOrAbove...` rather than `max...` because the comparison is
 * inclusive: a delta of exactly 60 minutes forces review. CRM-1004/CAL-A4 sits
 * exactly on this boundary, so a name that reads "60 is allowed, 61 is not"
 * would be actively misleading.
 */
export const HARD_AMBIGUITY_RULES = {
  reviewAtOrAboveTimeDifferenceMinutes: 60,
}

export const AUTO_MATCH_THRESHOLD = 0.85
export const REVIEW_THRESHOLD = 0.65

/**
 * Within-source dedupe collapses a pair only above this. It is deliberately
 * higher than the cross-source auto-match threshold: destroying a source record
 * is irreversible, so it demands more evidence than merely asserting that two
 * records from different systems describe the same meeting.
 */
export const DUPLICATE_COLLAPSE_THRESHOLD = 0.9
export const DUPLICATE_SUSPICION_THRESHOLD = 0.6

/**
 * How close a runner-up must be to the chosen assignment before the assignment
 * counts as genuinely ambiguous.
 *
 * A distant runner-up is recorded as an alternative but does not force review:
 * CAL-A6 scores 0.73 against a winner at 0.95, which is a clear decision that
 * happens to have a second candidate. A runner-up inside this margin means 1:1
 * assignment effectively broke a tie, and that is worth a human's attention.
 */
export const AMBIGUOUS_ALTERNATIVE_MARGIN = 0.1

/** Candidate blocking window, in days, around the local meeting date. */
export const BLOCKING_WINDOW_DAYS = 1

/** Corporate suffixes stripped before comparing a company name to a domain. */
export const CORPORATE_SUFFIXES = [
  'capital',
  'group',
  'partners',
  'holdings',
  'ventures',
  'advisors',
  'investments',
  'institutional',
  'wealth',
  'management',
  'associates',
  'llc',
  'inc',
  'ltd',
  'lp',
]

/** Tokens that mark a location as virtual. */
export const VIRTUAL_LOCATION_PATTERN =
  /(zoom|teams|meet\.google|webex|virtual|hangout|https?:\/\/)/i

/** Sentinel values that stand in for "not a real person". */
export const CLIENT_NAME_SENTINELS = ['multiple', 'various', 'n/a', 'tbd', 'unknown']
