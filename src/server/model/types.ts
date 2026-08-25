/**
 * The canonical domain model, shared verbatim between the reconciliation engine
 * and the React client.
 *
 * Governing principle: never let normalization increase epistemic certainty.
 * Every type here exists to carry evidence forward rather than to collapse it.
 */

export type Source = 'crm' | 'calendar'

// ---------------------------------------------------------------------------
// Raw source records
// ---------------------------------------------------------------------------

export interface RawCrmEvent {
  crm_id: string
  subject: string | null
  client_name: string | null
  client_company: string | null
  relationship_owner: string | null
  meeting_date: string | null
  meeting_time: string | null
  meeting_type: string | null
  location: string | null
  notes: string | null
  status: string | null
  created_at: string | null
}

export interface RawCalendarEvent {
  event_id: string
  title: string | null
  organizer: string | null
  attendees: string[]
  start_time: string | null
  end_time: string | null
  location: string | null
  description: string | null
  is_recurring: boolean
  status: string | null
  created_at: string | null
}

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

export type RepairRule =
  | 'date_format_normalized'
  | 'email_obfuscation_repaired'
  | 'sentinel_to_null'
  | 'timezone_assumed'
  | 'timestamp_seconds_added'

export interface Repair {
  source: Source
  recordId: string
  field: string
  rawValue: unknown
  repairedValue: unknown
  rule: RepairRule
  detail: string
}

export interface DataQualityWarning {
  source: Source
  recordId: string
  field: string
  detail: string
}

export interface IngestionResult<T> {
  valid: T[]
  repaired: { record: T; repairs: Repair[] }[]
  rejected: { source: Source; rawRecord: unknown; errors: string[] }[]
}

// ---------------------------------------------------------------------------
// Normalized records
// ---------------------------------------------------------------------------

/**
 * A point in time as the engine understands it.
 *
 * `instant` is null when a source gave a date but no time (CRM-1007). That is
 * absent evidence, not disagreeing evidence, and the scorer treats it as such.
 */
export interface NormalizedInstant {
  instant: string | null // ISO-8601 UTC
  localDate: string | null // YYYY-MM-DD in the assumed zone
  localTime: string | null // HH:mm in the assumed zone
  hasTime: boolean
  zoneAssumed: boolean
}

/**
 * Heterogeneous by design. A source contributes only what it actually observed.
 * The CRM has no attendee field and therefore never carries an email.
 */
export interface ParticipantIdentity {
  name?: string
  email?: string
  organization?: string
  role: 'owner' | 'client' | 'attendee'
}

export type MeetingModality = 'physical' | 'virtual' | 'unknown'

export type MeetingStatus =
  | 'completed'
  | 'confirmed'
  | 'scheduled'
  | 'tentative'
  | 'cancelled'

export interface NormalizedRecord {
  source: Source
  recordId: string
  title: string | null
  clientName: string | null
  clientCompany: string | null
  owner: string | null
  start: NormalizedInstant
  end: NormalizedInstant
  location: string | null
  modality: MeetingModality
  modalityDerivedFrom: { field: string; value: unknown }[]
  modalityRule: string
  status: MeetingStatus | null
  participants: ParticipantIdentity[]
  isRecurring: boolean
  notes: string | null
  description: string | null
  createdAt: string | null
  repairs: Repair[]
  warnings: DataQualityWarning[]
}

// ---------------------------------------------------------------------------
// Field reconciliation
// ---------------------------------------------------------------------------

export type DifferenceKind =
  | 'equal'
  | 'formatting'
  | 'refinement'
  | 'enrichment'
  | 'contradiction'

export type ConflictSeverity = 'material' | 'critical'

export interface Observation<T> {
  source: Source
  recordId: string
  value: T | null
}

export interface FieldResolution<T> {
  value: T
  resolution: Source | 'derived'
  observations: Observation<T>[]
  relationship: DifferenceKind
  conflict?: { severity: ConflictSeverity }
  detail: string
}

/**
 * Derived values reconcile exactly like observed ones. Each source derives its
 * own modality, and those derivations can contradict each other -- which is the
 * dataset's marquee conflict. Collapsing modality into a single derived value
 * would destroy the very disagreement the field exists to surface.
 */
export interface DerivedObservation<T> {
  source: Source
  recordId: string
  value: T
  derivedFrom: { field: string; value: unknown }[]
  rule: string
}

export interface DerivedFieldResolution<T> {
  value: T
  resolution: Source | 'derived'
  observations: DerivedObservation<T>[]
  relationship: DifferenceKind
  conflict?: { severity: ConflictSeverity }
  detail: string
}

export interface Conflict {
  field: string
  crmValue: unknown
  calendarValue: unknown
  severity: ConflictSeverity
  kind: DifferenceKind
  detail: string
}

export interface SourceValue<T> {
  source: Source
  recordId: string
  value: T
}

export interface UnifiedAttendee {
  identity: ParticipantIdentity
  sources: {
    crm?: { rawName?: string; rawOrganization?: string; role: string }
    calendar?: { rawEmail?: string; rawName?: string; role: string }
  }
  matchConfidence?: number
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export type SignalName =
  | 'client'
  | 'time'
  | 'participants'
  | 'owner'
  | 'title'

export interface MatchSignal {
  name: SignalName
  weight: number
  /** null means "not applicable" -- excluded from BOTH confidence ratios. */
  similarity: number | null
  detail: string
}

export type ReviewReason =
  | { kind: 'large_time_discrepancy'; minutes: number; detail: string }
  | { kind: 'insufficient_coverage'; coverage: number; detail: string }
  | { kind: 'multiple_viable_candidates'; candidateIds: string[]; detail: string }
  | { kind: 'identity_ambiguity'; detail: string }

export interface MatchCandidate {
  source: Source
  recordId: string
  confidence: number
  reason: string
}

export interface MatchEvidence {
  /** weightedAgreement / applicableWeight -- how well available evidence agrees. */
  confidence: number
  /** applicableWeight / totalPossibleWeight -- how much evidence existed at all. */
  coverage: number
  signals: MatchSignal[]
}

export type MatchStatus =
  | 'matched'
  | 'needs_review'
  | 'crm_only'
  | 'calendar_only'

export type SourceRelationship = {
  kind: 'possible_within_source_duplicate'
  source: Source
  recordIds: string[]
  confidence: number
  signals: MatchSignal[]
  detail: string
}

export type OperationalWarning = {
  kind: 'cancellation_disagreement'
  cancelledIn: Source[]
  activeIn: Source[]
  detail: string
}

// ---------------------------------------------------------------------------
// The unified meeting
// ---------------------------------------------------------------------------

export interface UnifiedMeeting {
  id: string
  client: {
    name: FieldResolution<string | null>
    company: FieldResolution<string | null>
  }
  title: FieldResolution<string | null>
  startTime: FieldResolution<string | null>
  endTime: FieldResolution<string | null>
  location: FieldResolution<string | null>
  status: FieldResolution<MeetingStatus | null>
  modality: DerivedFieldResolution<MeetingModality>
  attendees: UnifiedAttendee[]
  sourceSpecific: {
    crmNotes?: SourceValue<string>
    calendarDescription?: SourceValue<string>
  }
  reconciliation: {
    status: MatchStatus
    confidence?: number
    coverage?: number
    signals: MatchSignal[]
    reviewReasons: ReviewReason[]
    /** References, NOT assignments. An alternative never consumes a record. */
    alternatives: MatchCandidate[]
  }
  /** Derived from the fields above; never hand-maintained. */
  conflicts: Conflict[]
  /** Never suppressed by source precedence. */
  operationalWarnings: OperationalWarning[]
  lineage: {
    sourceRecords: { source: Source; recordId: string }[]
    relationships: SourceRelationship[]
  }
  dataQuality: {
    repairs: Repair[]
    warnings: DataQualityWarning[]
  }
}

export interface IngestionSummary {
  crm: { total: number; valid: number; repaired: number; rejected: number }
  calendar: { total: number; valid: number; repaired: number; rejected: number }
  repairs: Repair[]
  warnings: DataQualityWarning[]
  rejected: { source: Source; rawRecord: unknown; errors: string[] }[]
  relationships: SourceRelationship[]
  statusCounts: Record<MatchStatus, number>
  assumedTimeZone: string
}

export interface ReconcileOutput {
  meetings: UnifiedMeeting[]
  summary: IngestionSummary
}
