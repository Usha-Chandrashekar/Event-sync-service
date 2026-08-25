import { describe, expect, it } from 'vitest'
import { DateTime } from 'luxon'
import { parseNaiveTimestamp } from '../src/server/ingestion/repair'
import { meetingFor } from './helpers'

describe('timezone handling is declared, not inherited', () => {
  it('parses naive timestamps in the declared zone regardless of the host TZ', () => {
    // This is the guard that makes `TZ=Asia/Kolkata npm test` meaningful. If any
    // code path ever falls back to `new Date(string)`, this breaks.
    const parsed = parseNaiveTimestamp('2025-03-13T14:00:00')
    expect(parsed.zoneName).toBe('America/New_York')
    expect(parsed.toUTC().toISO()).toBe('2025-03-13T18:00:00.000Z')
  })

  it('applies daylight saving time rather than a fixed offset', () => {
    // US DST began 2025-03-09, so 2025-03-13 is EDT (UTC-4), not EST (UTC-5).
    expect(parseNaiveTimestamp('2025-03-13T14:00:00').offset).toBe(-240)
    expect(parseNaiveTimestamp('2025-02-13T14:00:00').offset).toBe(-300)
  })

  it('reads the one explicitly-zoned record as 15:00 local, not 14:00', () => {
    // CAL-A4 is the only Z-suffixed timestamp in either file.
    const asLocal = DateTime.fromISO('2025-03-13T19:00:00Z').setZone('America/New_York')
    expect(asLocal.toFormat('HH:mm')).toBe('15:00')
  })

  it('surfaces the resulting hour of disagreement instead of assuming it away', () => {
    // CRM-1004 states 14:00; CAL-A4 resolves to 15:00 local. Assuming a fixed
    // -05:00 offset would have made these agree exactly -- which is precisely
    // why we do not. The engine reports the gap rather than normalizing toward
    // the answer we would have preferred.
    const meeting = meetingFor('CRM-1004')
    expect(meeting.reconciliation.status).toBe('needs_review')
    expect(meeting.reconciliation.reviewReasons).toContainEqual(
      expect.objectContaining({ kind: 'large_time_discrepancy', minutes: 60 }),
    )
  })
})
