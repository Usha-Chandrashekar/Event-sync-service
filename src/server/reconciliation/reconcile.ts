import { ingestCalendar } from '../ingestion/calendar'
import { ingestCrm } from '../ingestion/crm'
import { ASSUMED_TIME_ZONE } from './config'
import { deduplicateWithinSource } from './deduplicate'
import { matchAcrossSources, type Pairing } from './match'
import {
  deriveConflicts,
  detectOperationalWarnings,
  mergeAttendees,
  resolveField,
  resolveModality,
} from './merge'
import type {
  IngestionResult,
  IngestionSummary,
  MatchStatus,
  NormalizedRecord,
  ReconcileOutput,
  SourceRelationship,
  UnifiedMeeting,
} from '../model/types'

function allRecords(result: IngestionResult<NormalizedRecord>): NormalizedRecord[] {
  return [...result.valid, ...result.repaired.map((r) => r.record)]
}

function relationshipsFor(
  relationships: SourceRelationship[],
  recordIds: string[],
): SourceRelationship[] {
  return relationships.filter((rel) => rel.recordIds.some((id) => recordIds.includes(id)))
}

function buildMeeting(
  id: string,
  crm: NormalizedRecord | null,
  calendar: NormalizedRecord | null,
  status: MatchStatus,
  pairing: Pairing | null,
  relationships: SourceRelationship[],
): UnifiedMeeting {
  const clientName = resolveField('clientName', crm, calendar, (r) => r.clientName)
  const clientCompany = resolveField('clientCompany', crm, calendar, (r) => r.clientCompany)
  const title = resolveField('title', crm, calendar, (r) => r.title)
  const startTime = resolveField('startTime', crm, calendar, (r) => r.start.instant)
  const endTime = resolveField('endTime', crm, calendar, (r) => r.end.instant)
  const location = resolveField('location', crm, calendar, (r) => r.location)
  const statusField = resolveField('status', crm, calendar, (r) => r.status)
  const modality = resolveModality(crm, calendar)

  const sourceRecords = [crm, calendar]
    .filter((r): r is NormalizedRecord => r !== null)
    .map((r) => ({ source: r.source, recordId: r.recordId }))

  const contributing = sourceRecords.map((r) => r.recordId)

  return {
    id,
    client: { name: clientName, company: clientCompany },
    title,
    startTime,
    endTime,
    location,
    status: statusField,
    modality,
    attendees: mergeAttendees(crm, calendar),
    sourceSpecific: {
      // Deliberately never reconciled against each other. Similar shape does not
      // imply equivalent semantics: the calendar description is what attendees
      // see, while CRM notes are sales-private ("Alan indicated potential $50M
      // commitment"). Merging them would produce a contradiction on every
      // matched pair and imply the two are interchangeable.
      ...(crm?.notes ? { crmNotes: { source: 'crm' as const, recordId: crm.recordId, value: crm.notes } } : {}),
      ...(calendar?.description
        ? {
            calendarDescription: {
              source: 'calendar' as const,
              recordId: calendar.recordId,
              value: calendar.description,
            },
          }
        : {}),
    },
    reconciliation: {
      status,
      ...(pairing ? { confidence: pairing.evidence.confidence, coverage: pairing.evidence.coverage } : {}),
      signals: pairing?.evidence.signals ?? [],
      reviewReasons: pairing?.decision.reviewReasons ?? [],
      alternatives: pairing?.alternatives ?? [],
    },
    conflicts: deriveConflicts({
      clientName,
      clientCompany,
      title,
      startTime,
      endTime,
      location,
      status: statusField,
      modality,
    }),
    operationalWarnings: detectOperationalWarnings(crm, calendar),
    lineage: {
      sourceRecords,
      relationships: relationshipsFor(relationships, contributing),
    },
    dataQuality: {
      repairs: [...(crm?.repairs ?? []), ...(calendar?.repairs ?? [])],
      warnings: [...(crm?.warnings ?? []), ...(calendar?.warnings ?? [])],
    },
  }
}

/**
 * The whole engine, as a pure function.
 *
 * No HTTP, no React, no filesystem. Given the same two arrays it returns the
 * same output every time, which is why determinism is asserted by a test rather
 * than by exposing a sync endpoint.
 */
export function reconcile(rawCrm: unknown[], rawCalendar: unknown[]): ReconcileOutput {
  const crmIngestion = ingestCrm(rawCrm)
  const calendarIngestion = ingestCalendar(rawCalendar)

  const crmDedupe = deduplicateWithinSource(allRecords(crmIngestion))
  const calendarDedupe = deduplicateWithinSource(allRecords(calendarIngestion))
  const relationships = [...crmDedupe.relationships, ...calendarDedupe.relationships]

  const { pairings, unmatchedCrm, unmatchedCalendar } = matchAcrossSources(
    crmDedupe.records,
    calendarDedupe.records,
  )

  const meetings: UnifiedMeeting[] = []

  pairings.forEach((pairing, index) => {
    meetings.push(
      buildMeeting(
        `meeting-${String(index + 1).padStart(3, '0')}`,
        pairing.crm,
        pairing.calendar,
        pairing.decision.status === 'matched' ? 'matched' : 'needs_review',
        pairing,
        relationships,
      ),
    )
  })

  // Unconsumed records become first-class meetings in their own right. A record
  // referenced as an alternative was never consumed, so it appears here too --
  // CAL-A6 is both an alternative on the Pinnacle meeting and its own
  // calendar-only entry.
  unmatchedCrm.forEach((record, index) => {
    meetings.push(
      buildMeeting(`crm-only-${String(index + 1).padStart(3, '0')}`, record, null, 'crm_only', null, relationships),
    )
  })

  unmatchedCalendar.forEach((record, index) => {
    meetings.push(
      buildMeeting(
        `calendar-only-${String(index + 1).padStart(3, '0')}`,
        null,
        record,
        'calendar_only',
        null,
        relationships,
      ),
    )
  })

  meetings.sort((a, b) => {
    const aTime = a.startTime.value ?? ''
    const bTime = b.startTime.value ?? ''
    if (aTime === bTime) return a.id.localeCompare(b.id)
    if (aTime === '') return 1
    if (bTime === '') return -1
    return aTime < bTime ? -1 : 1
  })

  const statusCounts = meetings.reduce<Record<MatchStatus, number>>(
    (acc, meeting) => {
      acc[meeting.reconciliation.status] += 1
      return acc
    },
    { matched: 0, needs_review: 0, crm_only: 0, calendar_only: 0 },
  )

  const summary: IngestionSummary = {
    crm: {
      total: rawCrm.length,
      valid: crmIngestion.valid.length,
      repaired: crmIngestion.repaired.length,
      rejected: crmIngestion.rejected.length,
    },
    calendar: {
      total: rawCalendar.length,
      valid: calendarIngestion.valid.length,
      repaired: calendarIngestion.repaired.length,
      rejected: calendarIngestion.rejected.length,
    },
    repairs: [
      ...crmIngestion.repaired.flatMap((r) => r.repairs),
      ...calendarIngestion.repaired.flatMap((r) => r.repairs),
    ],
    warnings: [
      ...allRecords(crmIngestion).flatMap((r) => r.warnings),
      ...allRecords(calendarIngestion).flatMap((r) => r.warnings),
    ],
    rejected: [...crmIngestion.rejected, ...calendarIngestion.rejected],
    relationships,
    statusCounts,
    assumedTimeZone: ASSUMED_TIME_ZONE,
  }

  return { meetings, summary }
}
