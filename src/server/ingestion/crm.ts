import { crmEventSchema } from './schema'
import {
  instantFromDateAndTime,
  repairDate,
  sentinelToNull,
  type RepairContext,
} from './repair'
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

const CRM_STATUS: Record<string, MeetingStatus> = {
  completed: 'completed',
  confirmed: 'confirmed',
  scheduled: 'scheduled',
  tentative: 'tentative',
  cancelled: 'cancelled',
  canceled: 'cancelled',
}

/**
 * The CRM's `meeting_type` is a first-class modality statement; the calendar has
 * no equivalent field and must infer modality from its location string. Both
 * derivations are recorded so the two can be compared -- and disagree.
 */
function deriveModality(record: {
  meeting_type?: string | null
  location?: string | null
}): { modality: MeetingModality; derivedFrom: { field: string; value: unknown }[]; rule: string } {
  const type = record.meeting_type?.trim().toLowerCase()
  if (type === 'virtual') {
    return {
      modality: 'virtual',
      derivedFrom: [{ field: 'meeting_type', value: record.meeting_type }],
      rule: 'crm_meeting_type',
    }
  }
  if (type === 'in-person' || type === 'internal') {
    return {
      modality: 'physical',
      derivedFrom: [{ field: 'meeting_type', value: record.meeting_type }],
      rule: 'crm_meeting_type',
    }
  }
  if (record.location && VIRTUAL_LOCATION_PATTERN.test(record.location)) {
    return {
      modality: 'virtual',
      derivedFrom: [{ field: 'location', value: record.location }],
      rule: 'location_pattern',
    }
  }
  return { modality: 'unknown', derivedFrom: [], rule: 'no_signal' }
}

export function ingestCrm(raw: unknown[]): IngestionResult<NormalizedRecord> {
  const result: IngestionResult<NormalizedRecord> = { valid: [], repaired: [], rejected: [] }

  for (const item of raw) {
    const parsed = crmEventSchema.safeParse(item)
    if (!parsed.success) {
      result.rejected.push({
        source: 'crm',
        rawRecord: item,
        errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      })
      continue
    }

    const event = parsed.data
    const ctx: RepairContext = { source: 'crm', recordId: event.crm_id }
    const repairs: Repair[] = []
    const warnings: DataQualityWarning[] = []

    const date = repairDate(event.meeting_date, ctx, 'meeting_date')
    repairs.push(...date.repairs)
    warnings.push(...date.warnings)

    const start = instantFromDateAndTime(date.value, event.meeting_time ?? null, ctx, 'meeting_time')
    repairs.push(...start.repairs)
    warnings.push(...start.warnings)

    if (!event.meeting_time) {
      warnings.push({
        source: 'crm',
        recordId: event.crm_id,
        field: 'meeting_time',
        detail: 'No meeting time recorded; the time signal is unavailable for this record.',
      })
    }

    const clientName = sentinelToNull(event.client_name, ctx, 'client_name')
    repairs.push(...clientName.repairs)

    const modality = deriveModality(event)

    // The CRM has no attendee list. Everything here is something the CRM
    // actually observed -- a name and possibly an organization. Never an email:
    // the CRM was never told one, and inventing one would be inference dressed
    // up as observation.
    const participants: ParticipantIdentity[] = []
    if (event.relationship_owner) {
      participants.push({ name: event.relationship_owner, role: 'owner' })
    }
    if (clientName.value) {
      participants.push({
        name: clientName.value,
        organization: event.client_company ?? undefined,
        role: 'client',
      })
    }

    const record: NormalizedRecord = {
      source: 'crm',
      recordId: event.crm_id,
      title: event.subject ?? null,
      clientName: clientName.value,
      clientCompany: event.client_company ?? null,
      owner: event.relationship_owner ?? null,
      start: start.value,
      end: {
        instant: null,
        localDate: start.value.localDate,
        localTime: null,
        hasTime: false,
        zoneAssumed: false,
      },
      location: event.location ?? null,
      modality: modality.modality,
      modalityDerivedFrom: modality.derivedFrom,
      modalityRule: modality.rule,
      status: event.status ? (CRM_STATUS[event.status.trim().toLowerCase()] ?? null) : null,
      participants,
      isRecurring: false,
      notes: event.notes && event.notes.trim() !== '' ? event.notes : null,
      description: null,
      createdAt: event.created_at ?? null,
      repairs,
      warnings,
    }

    if (repairs.length > 0) result.repaired.push({ record, repairs })
    else result.valid.push(record)
  }

  return result
}
