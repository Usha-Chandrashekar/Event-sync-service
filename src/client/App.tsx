import { useEffect, useMemo, useState } from 'react'
import type { IngestionSummary, MatchStatus, UnifiedMeeting } from '../server/model/types'
import { MeetingDetail } from './components/MeetingDetail'

const STATUS_LABEL: Record<MatchStatus, string> = {
  matched: 'Matched',
  needs_review: 'Needs review',
  crm_only: 'CRM only',
  calendar_only: 'Calendar only',
}

function formatWhen(iso: string | null, fallbackLabel: string): string {
  if (!iso) return fallbackLabel
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function App() {
  const [meetings, setMeetings] = useState<UnifiedMeeting[]>([])
  const [summary, setSummary] = useState<IngestionSummary | null>(null)
  const [filter, setFilter] = useState<MatchStatus | 'all'>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([
      fetch('/api/meetings').then((r) => r.json()),
      fetch('/api/ingestion-summary').then((r) => r.json()),
    ])
      .then(([m, s]) => {
        setMeetings(m)
        setSummary(s)
      })
      .catch(() => setError('Could not reach the API. Is the server running on port 3000?'))
  }, [])

  const visible = useMemo(
    () => (filter === 'all' ? meetings : meetings.filter((m) => m.reconciliation.status === filter)),
    [meetings, filter],
  )

  if (error) return <div className="app"><p className="empty">{error}</p></div>

  return (
    <div className="app">
      <header>
        <h1>Reconciled meetings</h1>
        <p>
          {meetings.length} meetings from {summary?.crm.total ?? 0} CRM records and{' '}
          {summary?.calendar.total ?? 0} calendar records. Naive timestamps interpreted as{' '}
          {summary?.assumedTimeZone ?? '…'}. Expand any row to see why the engine decided what it did.
        </p>
      </header>

      <div className="counts">
        <button className={filter === 'all' ? 'count active' : 'count'} onClick={() => setFilter('all')}>
          <strong>{meetings.length}</strong> All
        </button>
        {(Object.keys(STATUS_LABEL) as MatchStatus[]).map((status) => (
          <button
            key={status}
            className={filter === status ? 'count active' : 'count'}
            onClick={() => setFilter(status)}
          >
            <strong>{summary?.statusCounts[status] ?? 0}</strong> {STATUS_LABEL[status]}
          </button>
        ))}
      </div>

      {visible.length === 0 && <p className="empty">No meetings in this view.</p>}

      {visible.map((meeting) => {
        const critical = meeting.conflicts.filter((c) => c.severity === 'critical').length
        const material = meeting.conflicts.filter((c) => c.severity === 'material').length
        const isOpen = expanded === meeting.id

        return (
          <article className="meeting" key={meeting.id}>
            <div
              className="meeting-head"
              onClick={() => setExpanded(isOpen ? null : meeting.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setExpanded(isOpen ? null : meeting.id)}
            >
              <div>
                <div className="meeting-title">{meeting.title.value ?? 'Untitled meeting'}</div>
                <div className="meeting-sub">
                  {formatWhen(meeting.startTime.value, 'No time recorded')}
                  {meeting.client.name.value ? ` · ${meeting.client.name.value}` : ''}
                  {meeting.client.company.value ? ` · ${meeting.client.company.value}` : ''}
                  {' · '}
                  {meeting.lineage.sourceRecords.map((r) => r.recordId).join(' + ')}
                </div>
              </div>
              <div className="pills">
                <span className={`pill ${meeting.reconciliation.status}`}>
                  {STATUS_LABEL[meeting.reconciliation.status]}
                </span>
                {critical > 0 && <span className="pill critical">{critical} critical</span>}
                {material > 0 && <span className="pill material">{material} material</span>}
                {meeting.operationalWarnings.map((w) => (
                  <span className="pill critical" key={w.kind}>
                    {w.kind.replace(/_/g, ' ')}
                  </span>
                ))}
                {meeting.dataQuality.repairs.length > 0 && (
                  <span className="pill">{meeting.dataQuality.repairs.length} repaired</span>
                )}
                {meeting.reconciliation.confidence !== undefined && (
                  <span className="pill">
                    {(meeting.reconciliation.confidence * 100).toFixed(0)}% /{' '}
                    {((meeting.reconciliation.coverage ?? 0) * 100).toFixed(0)}%
                  </span>
                )}
              </div>
            </div>
            {isOpen && <MeetingDetail meeting={meeting} />}
          </article>
        )
      })}
    </div>
  )
}
