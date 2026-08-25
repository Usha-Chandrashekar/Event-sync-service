import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { reconcile } from '../src/server/reconciliation/reconcile'
import type { ReconcileOutput, UnifiedMeeting } from '../src/server/model/types'

const dataDir = resolve(import.meta.dirname, '../data')

export function loadRaw(): { crm: unknown[]; calendar: unknown[] } {
  return {
    crm: JSON.parse(readFileSync(resolve(dataDir, 'crm_events.json'), 'utf8')),
    calendar: JSON.parse(readFileSync(resolve(dataDir, 'calendar_events.json'), 'utf8')),
  }
}

let cached: ReconcileOutput | null = null

export function output(): ReconcileOutput {
  if (!cached) {
    const { crm, calendar } = loadRaw()
    cached = reconcile(crm, calendar)
  }
  return cached
}

/** The meeting that a given source record ended up in. */
export function meetingFor(recordId: string): UnifiedMeeting {
  const meeting = output().meetings.find((m) =>
    m.lineage.sourceRecords.some((r) => r.recordId === recordId),
  )
  if (!meeting) throw new Error(`No meeting contains source record ${recordId}`)
  return meeting
}

export function meetingsFor(recordId: string): UnifiedMeeting[] {
  return output().meetings.filter((m) =>
    m.lineage.sourceRecords.some((r) => r.recordId === recordId),
  )
}
