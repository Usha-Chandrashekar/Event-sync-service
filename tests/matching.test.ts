import { describe, expect, it } from 'vitest'
import { classifyMatch } from '../src/server/reconciliation/classify'
import { participantSimilarity } from '../src/server/reconciliation/similarity/participant'
import { ingestCrm } from '../src/server/ingestion/crm'
import { loadRaw, meetingFor, meetingsFor, output } from './helpers'

describe('evidence: confidence and coverage answer different questions', () => {
  it('excludes an absent signal from both ratios rather than scoring it zero', () => {
    // CRM-1007 has no meeting_time. That is absent evidence, not disagreeing
    // evidence: confidence stays high because what IS known agrees, while
    // coverage drops to record that the time signal never applied.
    const meeting = meetingFor('CRM-1007')
    expect(meeting.reconciliation.status).toBe('matched')
    expect(meeting.reconciliation.confidence).toBeGreaterThan(0.85)
    expect(meeting.reconciliation.coverage).toBeCloseTo(0.7, 5)
    expect(meeting.reconciliation.signals.find((s) => s.name === 'time')?.similarity).toBeNull()
  })

  it('refuses to auto-match on thin evidence even at perfect confidence', () => {
    // The CAL-A11 failure mode: empty attendees, null location, null
    // description. A weighted average over one surviving signal is not a
    // weighted average, so the coverage floor gates it.
    const decision = classifyMatch({ confidence: 1, coverage: 0.3, signals: [] }, null)
    expect(decision.status).toBe('needs_review')
    expect(decision.reviewReasons).toContainEqual(
      expect.objectContaining({ kind: 'insufficient_coverage' }),
    )
  })

  it('leaves CAL-A11 as its own calendar-only meeting', () => {
    const meetings = meetingsFor('CAL-A11')
    expect(meetings).toHaveLength(1)
    expect(meetings[0].reconciliation.status).toBe('calendar_only')
  })

  it('holds a materially different meeting time for review despite strong identity', () => {
    // CRM-1016 / CAL-A17: same topic, date and participants, two hours apart.
    const meeting = meetingFor('CRM-1016')
    expect(meeting.reconciliation.status).toBe('needs_review')
    expect(meeting.reconciliation.coverage).toBe(1)
    expect(meeting.reconciliation.reviewReasons).toContainEqual(
      expect.objectContaining({ kind: 'large_time_discrepancy', minutes: 120 }),
    )
  })
})

describe('participant identity is compared, never synthesized', () => {
  it('never puts an email on a CRM participant', () => {
    // The guard for the corollary: derived evidence may support comparison but
    // must never be represented as source-observed data. The domain
    // abbreviations in this dataset (pinnaclegp, atlasvc, crestviewhold) are
    // unrecoverable from company names anyway, so forward synthesis would be
    // both unsound and wrong.
    const { crm } = loadRaw()
    const ingested = ingestCrm(crm)
    const records = [...ingested.valid, ...ingested.repaired.map((r) => r.record)]
    const emails = records.flatMap((r) => r.participants.map((p) => p.email)).filter(Boolean)
    expect(emails).toEqual([])
  })

  it('matches a CRM name against a calendar address in the safe direction', () => {
    const result = participantSimilarity(
      [{ name: 'Lisa Tran', organization: 'Atlas Ventures', role: 'client' }],
      [{ email: 'lisa.tran@atlasvc.com', organization: 'atlasvc.com', role: 'attendee' }],
    )
    expect(result.similarity).toBe(1)
  })

  it('uses the overlap coefficient so a sparse source is not penalised', () => {
    // The CRM has no attendee field; on an internal meeting it knows one person
    // while the calendar lists four. Jaccard would score this 0.25 and slide
    // every internal meeting into review.
    const result = participantSimilarity(
      [{ name: 'Sarah Chen', role: 'owner' }],
      [
        { email: 'sarah.chen@firma.com', role: 'owner' },
        { email: 'james.wu@firma.com', role: 'attendee' },
        { email: 'priya.sharma@firma.com', role: 'attendee' },
        { email: 'michael.ross@firma.com', role: 'attendee' },
      ],
    )
    expect(result.similarity).toBe(1)
    // ...but the trace must not imply the two sets are identical.
    expect(result.leftCount).toBe(1)
    expect(result.rightCount).toBe(4)
    expect(result.detail).toContain('1 of 1')
  })

  it('matches internal meetings despite a null client on both sides', () => {
    for (const id of ['CRM-1006', 'CRM-1009', 'CRM-1013', 'CRM-1019']) {
      const meeting = meetingFor(id)
      expect(meeting.lineage.sourceRecords).toHaveLength(2)
      expect(meeting.reconciliation.signals.find((s) => s.name === 'client')?.similarity).toBeNull()
    }
  })
})

describe('1:1 assignment preserves ambiguity instead of destroying it', () => {
  it('detects CAL-A5 / CAL-A6 as a possible duplicate without collapsing either', () => {
    const a5 = meetingsFor('CAL-A5')
    const a6 = meetingsFor('CAL-A6')
    expect(a5).toHaveLength(1)
    expect(a6).toHaveLength(1)
    expect(a5[0].lineage.relationships[0]).toMatchObject({
      kind: 'possible_within_source_duplicate',
      recordIds: ['CAL-A5', 'CAL-A6'],
    })
  })

  it('does not consume an alternative candidate', () => {
    // The invariant: an alternative is a REFERENCE, not an assignment. CAL-A6
    // is cited by the Pinnacle meeting AND remains its own calendar-only
    // meeting. "Appears as an alternative and disappears from the output" would
    // be a silent destructive merge.
    const pinnacle = meetingFor('CRM-1005')
    expect(pinnacle.reconciliation.alternatives).toContainEqual(
      expect.objectContaining({ recordId: 'CAL-A6' }),
    )

    const a6 = meetingsFor('CAL-A6')
    expect(a6).toHaveLength(1)
    expect(a6[0].reconciliation.status).toBe('calendar_only')
    expect(a6[0].id).not.toBe(pinnacle.id)
  })

  it('keeps a recurring series intact', () => {
    // CAL-A3 and CAL-A18 are identical but for the date: same title, same four
    // attendees, same 09:00, is_recurring true. Keying dedupe on the absolute
    // instant rather than title-plus-time-of-day is what protects them.
    const a3 = meetingsFor('CAL-A3')
    const a18 = meetingsFor('CAL-A18')
    expect(a3).toHaveLength(1)
    expect(a18).toHaveLength(1)
    expect(a3[0].id).not.toBe(a18[0].id)
    expect(a3[0].lineage.relationships).toEqual([])
  })

  it('consumes every source record at most once', () => {
    const seen = new Map<string, number>()
    for (const meeting of output().meetings) {
      for (const record of meeting.lineage.sourceRecords) {
        seen.set(record.recordId, (seen.get(record.recordId) ?? 0) + 1)
      }
    }
    for (const [recordId, count] of seen) {
      expect(count, `${recordId} appears in ${count} meetings`).toBe(1)
    }
  })

  it('accounts for every input record exactly once', () => {
    const { crm, calendar } = loadRaw()
    const counts = output().summary.statusCounts
    const pairings = counts.matched + counts.needs_review
    expect(pairings + counts.crm_only).toBe(crm.length)
    expect(pairings + counts.calendar_only).toBe(calendar.length)
    expect(output().meetings).toHaveLength(pairings + counts.crm_only + counts.calendar_only)
  })
})
