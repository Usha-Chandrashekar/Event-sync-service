import { classifyDifference } from './difference'
import { identitySimilarity } from './similarity/participant'
import type {
  Conflict,
  ConflictSeverity,
  DerivedFieldResolution,
  DerivedObservation,
  DifferenceKind,
  FieldResolution,
  MeetingModality,
  MeetingStatus,
  NormalizedRecord,
  Observation,
  OperationalWarning,
  ParticipantIdentity,
  Source,
  UnifiedAttendee,
} from '../model/types'

/**
 * Source precedence.
 *
 * Documented, never silently applied -- every observation is retained on the
 * field regardless of which one wins. The reasoning: the calendar is
 * operationally authoritative for scheduling (it is what people's day is built
 * from), while the CRM is authoritative for the relationship (it is where the
 * client, the owner and the deal state live).
 */
const PREFERENCE: Record<string, Source> = {
  title: 'calendar',
  startTime: 'calendar',
  endTime: 'calendar',
  location: 'calendar',
  clientName: 'crm',
  clientCompany: 'crm',
  status: 'crm',
  modality: 'calendar',
}

/**
 * Fields that can raise a conflict at all.
 *
 * `title` is deliberately absent. A title is a human-authored label, not an
 * operational fact: "Quick Check-in" against "Michael Reeves - Quick Sync" is
 * two systems naming the same meeting differently, which is expected behaviour
 * rather than disagreement about the world. Treating every reworded subject
 * line as a conflict produced seven badges on this dataset and buried the two
 * that matter. Both titles remain visible on the field's observations; they
 * just do not raise an alarm.
 *
 * Same reasoning as keeping CRM notes and calendar descriptions unreconciled.
 */
const CONFLICT_BEARING_FIELDS = new Set([
  'modality',
  'status',
  'location',
  'startTime',
  'endTime',
  'clientName',
  'clientCompany',
])

function severityFor(field: string, kind: DifferenceKind): ConflictSeverity | undefined {
  if (kind !== 'contradiction') return undefined
  if (!CONFLICT_BEARING_FIELDS.has(field)) return undefined
  // Being in the wrong place, or believing a dead meeting is live, are the two
  // ways this data gets someone's day wrong.
  if (field === 'modality' || field === 'status') return 'critical'
  return 'material'
}

/**
 * The two sources speak different status vocabularies.
 *
 * The CRM tracks a meeting's lifecycle -- Scheduled, Confirmed, Completed --
 * while the calendar tracks invitation state: confirmed or tentative. Flattening
 * both into one enum and then comparing them as a single scale manufactures
 * conflicts that do not exist: CRM-1001 "completed" against CAL-A1 "confirmed"
 * is not a disagreement, since a meeting that happened was obviously confirmed.
 *
 * Only genuinely incompatible states are contradictions. A cancellation on one
 * side and an active state on the other is the case that gets someone's day
 * wrong, and it is critical. A tentative-versus-firm split is a real difference
 * in commitment, but a lesser one.
 */
const LIVE_LIFECYCLE = new Set<MeetingStatus>(['completed', 'confirmed', 'scheduled'])

function classifyStatusDifference(
  crmStatus: MeetingStatus | null,
  calendarStatus: MeetingStatus | null,
): { kind: DifferenceKind; detail: string } {
  if (crmStatus === calendarStatus) {
    return { kind: 'equal', detail: 'Both sources record the same status.' }
  }
  if (!crmStatus || !calendarStatus) {
    const present = crmStatus ? 'The CRM' : 'The calendar'
    return { kind: 'enrichment', detail: `${present} supplied a status the other source did not have.` }
  }

  const cancelled = [crmStatus, calendarStatus].filter((s) => s === 'cancelled').length
  if (cancelled === 1) {
    const cancelledSide = crmStatus === 'cancelled' ? 'The CRM' : 'The calendar'
    const activeSide = crmStatus === 'cancelled' ? 'the calendar' : 'the CRM'
    return {
      kind: 'contradiction',
      detail: `${cancelledSide} records this meeting as cancelled while ${activeSide} still shows it as ${crmStatus === 'cancelled' ? calendarStatus : crmStatus}.`,
    }
  }

  if (LIVE_LIFECYCLE.has(crmStatus) && LIVE_LIFECYCLE.has(calendarStatus)) {
    return {
      kind: 'formatting',
      detail:
        `The CRM tracks lifecycle ("${crmStatus}") while the calendar tracks invitation state ` +
        `("${calendarStatus}"). Different vocabularies for a live meeting, not a disagreement.`,
    }
  }

  return {
    kind: 'contradiction',
    detail: `The CRM records "${crmStatus}" while the calendar records "${calendarStatus}"; the two imply different levels of commitment.`,
  }
}

export function resolveField<T>(
  field: string,
  crm: NormalizedRecord | null,
  calendar: NormalizedRecord | null,
  pick: (record: NormalizedRecord) => T | null,
): FieldResolution<T | null> {
  const observations: Observation<T | null>[] = []
  if (crm) observations.push({ source: 'crm', recordId: crm.recordId, value: pick(crm) })
  if (calendar) observations.push({ source: 'calendar', recordId: calendar.recordId, value: pick(calendar) })

  const crmValue = crm ? pick(crm) : null
  const calendarValue = calendar ? pick(calendar) : null

  if (!crm || !calendar) {
    const only = crm ?? calendar!
    return {
      value: pick(only),
      resolution: only.source,
      observations,
      relationship: 'equal',
      detail: `Only ${only.source === 'crm' ? 'the CRM' : 'the calendar'} contributed to this meeting.`,
    }
  }

  const difference =
    field === 'status'
      ? classifyStatusDifference(crmValue as MeetingStatus | null, calendarValue as MeetingStatus | null)
      : classifyDifference(crmValue, calendarValue)
  const preferred = PREFERENCE[field] ?? 'calendar'

  // Enrichment resolves to whichever side actually has a value, regardless of
  // precedence. Preferring an empty field would discard the only observation.
  let resolution: Source = preferred
  if (difference.kind === 'enrichment') {
    resolution = crmValue === null || crmValue === undefined || crmValue === '' ? 'calendar' : 'crm'
  } else if (difference.kind === 'refinement') {
    const crmLength = String(crmValue ?? '').length
    const calendarLength = String(calendarValue ?? '').length
    resolution = crmLength > calendarLength ? 'crm' : 'calendar'
  }

  const severity = severityFor(field, difference.kind)

  return {
    value: resolution === 'crm' ? crmValue : calendarValue,
    resolution,
    observations,
    relationship: difference.kind,
    ...(severity ? { conflict: { severity } } : {}),
    detail: difference.detail,
  }
}

/**
 * Modality reconciles like any other field, because each source derives its own.
 *
 * This is what makes the dataset's marquee conflict fall out deterministically:
 * CRM-1002 says `meeting_type: "In-Person"` at an NYC office, CAL-A2 carries a
 * Zoom link. Comparing derived modality gives `physical` against `virtual` --
 * a contradiction, with no dependence on how similar two location strings look.
 * Collapsing modality into one global derived value would have preserved the
 * raw location disagreement while destroying the semantic one.
 */
export function resolveModality(
  crm: NormalizedRecord | null,
  calendar: NormalizedRecord | null,
): DerivedFieldResolution<MeetingModality> {
  const observations: DerivedObservation<MeetingModality>[] = []
  for (const record of [crm, calendar]) {
    if (!record) continue
    observations.push({
      source: record.source,
      recordId: record.recordId,
      value: record.modality,
      derivedFrom: record.modalityDerivedFrom,
      rule: record.modalityRule,
    })
  }

  if (!crm || !calendar) {
    const only = crm ?? calendar!
    return {
      value: only.modality,
      resolution: 'derived',
      observations,
      relationship: 'equal',
      detail: `Modality derived from ${only.source} via ${only.modalityRule}.`,
    }
  }

  if (crm.modality === calendar.modality) {
    return {
      value: crm.modality,
      resolution: 'derived',
      observations,
      relationship: 'equal',
      detail: `Both sources indicate a ${crm.modality} meeting.`,
    }
  }

  if (crm.modality === 'unknown' || calendar.modality === 'unknown') {
    const known = crm.modality === 'unknown' ? calendar : crm
    return {
      value: known.modality,
      resolution: known.source,
      observations,
      relationship: 'enrichment',
      detail: `Only ${known.source} carried enough information to determine modality (${known.modality}).`,
    }
  }

  return {
    value: calendar.modality,
    resolution: 'calendar',
    observations,
    relationship: 'contradiction',
    conflict: { severity: 'critical' },
    detail:
      `The CRM describes a ${crm.modality} meeting ("${crm.location ?? crm.modalityDerivedFrom[0]?.value}") ` +
      `while the calendar describes a ${calendar.modality} one ("${calendar.location}"). ` +
      `Someone following the wrong record turns up in the wrong place.`,
  }
}

/**
 * Attendees are a union with per-person lineage, not a winner-take-all field.
 *
 * A set-valued field has different reconciliation semantics from a scalar:
 * neither source is complete, so "which source won" is the wrong question. The
 * CRM knows the client's name and firm; the calendar knows an address. Both
 * facts are kept on the same person rather than one overwriting the other.
 */
export function mergeAttendees(
  crm: NormalizedRecord | null,
  calendar: NormalizedRecord | null,
): UnifiedAttendee[] {
  const merged: UnifiedAttendee[] = []

  const addCalendar = (participant: ParticipantIdentity, recordId: string) => {
    merged.push({
      identity: { ...participant },
      sources: {
        calendar: { rawEmail: participant.email, rawName: participant.name, role: participant.role },
      },
    })
  }

  if (calendar) for (const p of calendar.participants) addCalendar(p, calendar.recordId)

  if (crm) {
    for (const participant of crm.participants) {
      let best: UnifiedAttendee | null = null
      let bestScore = 0
      for (const candidate of merged) {
        const score = identitySimilarity(participant, candidate.identity)
        if (score > bestScore) {
          bestScore = score
          best = candidate
        }
      }

      if (best && bestScore >= 0.7) {
        best.identity.name = best.identity.name ?? participant.name
        best.identity.organization = participant.organization ?? best.identity.organization
        best.sources.crm = {
          rawName: participant.name,
          rawOrganization: participant.organization,
          role: participant.role,
        }
        best.matchConfidence = Math.round(bestScore * 100) / 100
      } else {
        merged.push({
          identity: { ...participant },
          sources: {
            crm: {
              rawName: participant.name,
              rawOrganization: participant.organization,
              role: participant.role,
            },
          },
        })
      }
    }
  }

  return merged
}

/**
 * Precedence must never suppress a cancellation.
 *
 * Status resolves in the CRM's favour, so a CRM `confirmed` against a calendar
 * `cancelled` would otherwise yield a canonical "confirmed" with the
 * contradiction buried in a field detail. Resolved display value and
 * operational warning are separate concerns: a cancellation anywhere raises a
 * warning regardless of which value won. The dataset only exercises the
 * CRM-cancelled direction (CRM-1009 against CAL-A10), but the rule is symmetric
 * on purpose.
 */
export function detectOperationalWarnings(
  crm: NormalizedRecord | null,
  calendar: NormalizedRecord | null,
): OperationalWarning[] {
  if (!crm || !calendar) return []

  const cancelledIn: Source[] = []
  const activeIn: Source[] = []
  for (const record of [crm, calendar]) {
    if (record.status === 'cancelled') cancelledIn.push(record.source)
    else if (record.status) activeIn.push(record.source)
  }

  if (cancelledIn.length === 0 || activeIn.length === 0) return []

  return [
    {
      kind: 'cancellation_disagreement',
      cancelledIn,
      activeIn,
      detail:
        `${cancelledIn.join(' and ')} records this meeting as cancelled while ` +
        `${activeIn.join(' and ')} still shows it as active. Someone may travel to a meeting that is not happening.`,
    },
  ]
}

/** Conflicts are DERIVED from the resolved fields. One source of truth. */
export function deriveConflicts(
  fields: Record<string, FieldResolution<unknown> | DerivedFieldResolution<MeetingModality>>,
): Conflict[] {
  const conflicts: Conflict[] = []

  for (const [field, resolution] of Object.entries(fields)) {
    // The field's own `conflict` marker is the authority. A contradiction on a
    // non-conflict-bearing field (a reworded title) stays visible in that
    // field's observations without raising an alarm here.
    if (resolution.relationship !== 'contradiction' || !resolution.conflict) continue
    const crm = resolution.observations.find((o) => o.source === 'crm')
    const calendar = resolution.observations.find((o) => o.source === 'calendar')
    conflicts.push({
      field,
      crmValue: crm?.value ?? null,
      calendarValue: calendar?.value ?? null,
      severity: resolution.conflict.severity,
      kind: 'contradiction',
      detail: resolution.detail,
    })
  }

  return conflicts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1))
}

export type { MeetingStatus }
