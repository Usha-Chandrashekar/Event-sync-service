import { calendarEventSchema } from './schema'
import { normalizeTimestamp, repairEmail, type RepairContext } from './repair'
import { VIRTUAL_LOCATION_PATTERN } from '../reconciliation/config'
import type {
  DataQualityWarning,
  IngestionResult,
  MeetingModality,
  MeetingStatus,
  NormalizedRecord,
  ParticipantIdentity,
  Repair,
} from '../model/types'

const CALENDAR_STATUS: Record<string, MeetingStatus> = {
  confirmed: 'confirmed',
  tentative: 'tentative',
  cancelled: 'cancelled',
  canceled: 'cancelled',
}

/**
 * The calendar has no modality field, so modality is inferred from the location
 * string. `null` location yields `unknown` rather than a guess -- absence of a
 * location is not evidence that a meeting is physical.
 */
function deriveModality(location: string | null): {
  modality: MeetingModality
  derivedFrom: { field: string; value: unknown }[]
  rule: string
} {
  if (!location) return { modality: 'unknown', derivedFrom: [], rule: 'no_signal' }
  if (VIRTUAL_LOCATION_PATTERN.test(location)) {
    return {
      modality: 'virtual',
      derivedFrom: [{ field: 'location', value: location }],
      rule: 'location_pattern',
    }
  }
  return {
    modality: 'physical',
    derivedFrom: [{ field: 'location', value: location }],
    rule: 'location_pattern_default_physical',
  }
}

export function ingestCalendar(raw: unknown[]): IngestionResult<NormalizedRecord> {
  const result: IngestionResult<NormalizedRecord> = { valid: [], repaired: [], rejected: [] }

  for (const item of raw) {
    const parsed = calendarEventSchema.safeParse(item)
    if (!parsed.success) {
      result.rejected.push({
        source: 'calendar',
        rawRecord: item,
        errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      })
      continue
    }

    const event = parsed.data
    const ctx: RepairContext = { source: 'calendar', recordId: event.event_id }
    const repairs: Repair[] = []
    const warnings: DataQualityWarning[] = []

    const start = normalizeTimestamp(event.start_time, ctx, 'start_time')
    repairs.push(...start.repairs)
    warnings.push(...start.warnings)

    const end = normalizeTimestamp(event.end_time, ctx, 'end_time')
    repairs.push(...end.repairs)
    warnings.push(...end.warnings)

    // The calendar observes email addresses. It generally does not observe
    // names, so a ParticipantIdentity from this source carries an email and,
    // where the address is well-formed, an organization domain. No name is
    // fabricated from the local part -- that inference belongs in the
    // similarity function, where it is visible, not in the record.
    const participants: ParticipantIdentity[] = []
    const rawAttendees = event.attendees ?? []
    for (const attendee of rawAttendees) {
      const fixed = repairEmail(attendee, ctx, 'attendees')
      repairs.push(...fixed.repairs)
      warnings.push(...fixed.warnings)

      const isEmail = fixed.value.includes('@')
      participants.push({
        email: isEmail ? fixed.value : undefined,
        name: isEmail ? undefined : fixed.value,
        organization: isEmail ? fixed.value.split('@')[1] : undefined,
        role: fixed.value === event.organizer ? 'owner' : 'attendee',
      })
    }

    if (rawAttendees.length === 0) {
      warnings.push({
        source: 'calendar',
        recordId: event.event_id,
        field: 'attendees',
        detail: 'No attendees recorded; the participant signal is unavailable for this record.',
      })
    }

    const modality = deriveModality(event.location ?? null)

    const record: NormalizedRecord = {
      source: 'calendar',
      recordId: event.event_id,
      title: event.title ?? null,
      // The calendar has no client concept at all. Leaving these null is the
      // honest representation; the client signal is simply not applicable on
      // this side, and the null-aware scorer handles that.
      clientName: null,
      clientCompany: null,
      owner: event.organizer ?? null,
      start: start.value,
      end: end.value,
      location: event.location ?? null,
      modality: modality.modality,
      modalityDerivedFrom: modality.derivedFrom,
      modalityRule: modality.rule,
      status: event.status ? (CALENDAR_STATUS[event.status.trim().toLowerCase()] ?? null) : null,
      participants,
      isRecurring: event.is_recurring ?? false,
      notes: null,
      description: event.description ?? null,
      createdAt: event.created_at ?? null,
      repairs,
      warnings,
    }

    if (repairs.length > 0) result.repaired.push({ record, repairs })
    else result.valid.push(record)
  }

  return result
}
