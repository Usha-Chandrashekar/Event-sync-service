import { describe, expect, it } from 'vitest'
import { classifyDifference } from '../src/server/reconciliation/difference'
import { reconcile } from '../src/server/reconciliation/reconcile'
import { loadRaw, meetingFor, output } from './helpers'

describe('conflicts: the two that matter, and nothing else', () => {
  it('flags a modality contradiction as critical', () => {
    // The problem statement's own example: the CRM says In-Person at an NYC
    // office, the calendar carries a Zoom link. Comparing DERIVED modality
    // makes this deterministic instead of hostage to string similarity.
    const meeting = meetingFor('CRM-1002')
    expect(meeting.modality.relationship).toBe('contradiction')
    expect(meeting.modality.conflict?.severity).toBe('critical')
    expect(meeting.conflicts).toContainEqual(
      expect.objectContaining({ field: 'modality', severity: 'critical' }),
    )
  })

  it('flags a cancellation and never lets precedence bury it', () => {
    // CRM-1009 is cancelled ("rescheduled to 3/26"); CAL-A10 still shows
    // confirmed. Status resolves in the CRM's favour, but the warning is raised
    // independently of which value wins the field.
    const meeting = meetingFor('CRM-1009')
    expect(meeting.status.value).toBe('cancelled')
    expect(meeting.conflicts).toContainEqual(
      expect.objectContaining({ field: 'status', severity: 'critical' }),
    )
    expect(meeting.operationalWarnings).toContainEqual(
      expect.objectContaining({ kind: 'cancellation_disagreement', cancelledIn: ['crm'] }),
    )
  })

  it('raises exactly three conflicts across the whole dataset', () => {
    // Naive string equality produces about thirteen, of which eleven are
    // cosmetic. Surfacing all of them satisfies the letter of "show where
    // conflicts exist" while defeating it.
    const all = output().meetings.flatMap((m) => m.conflicts)
    expect(all).toHaveLength(3)
    expect(all.filter((c) => c.severity === 'critical')).toHaveLength(2)
  })

  it('treats a venue named two ways as formatting, not a contradiction', () => {
    // "The Palm - DC" vs "The Palm Restaurant". Neither string contains the
    // other, so a strict containment test would badge the Fund VII closing
    // dinner as critical.
    const meeting = meetingFor('CRM-1017')
    expect(meeting.location.relationship).toBe('formatting')
    expect(meeting.conflicts).toEqual([])
  })

  it('treats a null against a value as enrichment', () => {
    // CRM-1007 has no location; the calendar says Zoom. That is the sync
    // service doing its job, and it should read as a win rather than a warning.
    const meeting = meetingFor('CRM-1007')
    expect(meeting.location.relationship).toBe('enrichment')
    expect(meeting.location.value).toBe('Zoom')
    expect(meeting.conflicts).toEqual([])
  })

  it('treats a more specific room as a refinement', () => {
    const meeting = meetingFor('CRM-1011')
    expect(meeting.location.relationship).toBe('refinement')
    expect(meeting.location.value).toBe('NYC Office - 12th Floor')
    expect(meeting.conflicts).toEqual([])
  })

  it('does not mistake two status vocabularies for a disagreement', () => {
    // The CRM tracks lifecycle (Completed), the calendar tracks invitation
    // state (confirmed). A meeting that happened was obviously confirmed.
    const meeting = meetingFor('CRM-1001')
    expect(meeting.status.relationship).toBe('formatting')
    expect(meeting.conflicts).toEqual([])
  })

  it('never reconciles CRM notes against calendar descriptions', () => {
    // Similar shape, different semantics: the calendar description is
    // attendee-visible, CRM notes are sales-private.
    const meeting = meetingFor('CRM-1020')
    expect(meeting.sourceSpecific.crmNotes?.value).toContain('$50M')
    for (const m of output().meetings) {
      expect(m.conflicts.map((c) => c.field)).not.toContain('notes')
      expect(m.conflicts.map((c) => c.field)).not.toContain('description')
    }
  })

  it('keeps both titles visible without raising an alarm', () => {
    // A title is a human-authored label, not an operational fact.
    const meeting = meetingFor('CRM-1019')
    const values = meeting.title.observations.map((o) => o.value)
    expect(values).toContain('Quarterly Business Review')
    expect(values).toContain('QBR - Q1 Wrap')
    expect(meeting.conflicts.map((c) => c.field)).not.toContain('title')
  })

  it('classifies differences without reference to any specific field', () => {
    expect(classifyDifference('Zoom', 'Zoom - https://zoom.us/j/1').kind).toBe('refinement')
    expect(classifyDifference(null, 'Boston Office').kind).toBe('enrichment')
    expect(classifyDifference('HQ - Boardroom', 'HQ - Boardroom').kind).toBe('equal')
    expect(classifyDifference('NYC Office - 30th Floor', 'Zoom - https://x').kind).toBe('contradiction')
  })
})

describe('malformed data is repaired and the repair stays visible', () => {
  const repairs = () => output().summary.repairs

  it('rejects nothing, because nothing here is unsalvageable', () => {
    expect(output().summary.rejected).toEqual([])
  })

  it('reassembles a non-ISO date', () => {
    expect(repairs()).toContainEqual(
      expect.objectContaining({
        recordId: 'CRM-1008',
        rule: 'date_format_normalized',
        rawValue: '03-15/2025',
        repairedValue: '2025-03-15',
      }),
    )
    // The repaired date is corroborated by CAL-A9, which it then matches.
    expect(meetingFor('CRM-1008').lineage.sourceRecords).toHaveLength(2)
  })

  it('completes a timestamp missing its seconds', () => {
    expect(repairs()).toContainEqual(
      expect.objectContaining({ recordId: 'CAL-A11', rule: 'timestamp_seconds_added' }),
    )
  })

  it('de-obfuscates an email address', () => {
    expect(repairs()).toContainEqual(
      expect.objectContaining({
        recordId: 'CAL-A16',
        rule: 'email_obfuscation_repaired',
        repairedValue: 'raj.patel@atlasvc.com',
      }),
    )
  })

  it('turns a placeholder into a null at the boundary', () => {
    // "Multiple" is not a person. Repairing it here keeps person-name matching
    // free of a magic case.
    expect(repairs()).toContainEqual(
      expect.objectContaining({ recordId: 'CRM-1017', rule: 'sentinel_to_null', rawValue: 'Multiple' }),
    )
    expect(meetingFor('CRM-1017').client.name.value).toBeNull()
  })

  it('attaches repairs to the meetings that depend on them', () => {
    expect(meetingFor('CRM-1008').dataQuality.repairs).toHaveLength(1)
    expect(meetingFor('CAL-A16').dataQuality.repairs).toHaveLength(1)
  })

  it('records an unparseable attendee as a warning rather than dropping it', () => {
    const warning = meetingFor('CAL-A20').dataQuality.warnings.find((w) =>
      w.detail.includes('external-guests'),
    )
    expect(warning).toBeDefined()
  })
})

describe('the engine is a pure, deterministic function', () => {
  it('returns identical output for identical input', () => {
    const { crm, calendar } = loadRaw()
    expect(reconcile(crm, calendar)).toEqual(reconcile(crm, calendar))
  })

  it('produces the documented status distribution', () => {
    expect(output().summary.statusCounts).toEqual({
      matched: 15,
      needs_review: 2,
      crm_only: 3,
      calendar_only: 5,
    })
  })
})
