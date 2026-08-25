import type { UnifiedMeeting } from '../../server/model/types'
import { EvidenceBar } from './EvidenceBar'
import { FieldRow } from './FieldRow'

export function MeetingDetail({ meeting }: { meeting: UnifiedMeeting }) {
  const { reconciliation, lineage, dataQuality, sourceSpecific } = meeting

  return (
    <div className="detail">
      <section>
        <h3>Why this meeting looks like this</h3>
        <EvidenceBar
          confidence={reconciliation.confidence}
          coverage={reconciliation.coverage}
          signals={reconciliation.signals}
          reviewReasons={reconciliation.reviewReasons}
        />
      </section>

      <section>
        <h3>Fields, and where each value came from</h3>
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Resolved value and observations</th>
              <th>Relationship</th>
              <th>Reasoning</th>
            </tr>
          </thead>
          <tbody>
            <FieldRow label="Title" field={meeting.title} />
            <FieldRow label="Client" field={meeting.client.name} />
            <FieldRow label="Company" field={meeting.client.company} />
            <FieldRow label="Start" field={meeting.startTime} />
            <FieldRow label="End" field={meeting.endTime} />
            <FieldRow label="Location" field={meeting.location} />
            <FieldRow label="Modality" field={meeting.modality} />
            <FieldRow label="Status" field={meeting.status} />
          </tbody>
        </table>
      </section>

      {meeting.attendees.length > 0 && (
        <section>
          <h3>Attendees — a union, not a winner</h3>
          <table>
            <thead>
              <tr>
                <th>Person</th>
                <th>Known to CRM as</th>
                <th>Known to calendar as</th>
                <th className="num">Identity match</th>
              </tr>
            </thead>
            <tbody>
              {meeting.attendees.map((attendee, index) => (
                <tr key={index}>
                  <td>{attendee.identity.name ?? attendee.identity.email ?? '—'}</td>
                  <td className="prose">
                    {attendee.sources.crm
                      ? [attendee.sources.crm.rawName, attendee.sources.crm.rawOrganization]
                          .filter(Boolean)
                          .join(' · ')
                      : '—'}
                  </td>
                  <td className="prose">{attendee.sources.calendar?.rawEmail ?? attendee.sources.calendar?.rawName ?? '—'}</td>
                  <td className="num">
                    {attendee.matchConfidence ? attendee.matchConfidence.toFixed(2) : <span className="na">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {reconciliation.alternatives.length > 0 && (
        <section>
          <h3>Other records that could have been this meeting</h3>
          {reconciliation.alternatives.map((alternative) => (
            <div className="notice" key={alternative.recordId}>
              <strong>
                {alternative.recordId} — {(alternative.confidence * 100).toFixed(0)}%
              </strong>
              <span>
                {alternative.reason} It was not consumed by this assignment, so it still appears in the list
                as its own meeting.
              </span>
            </div>
          ))}
        </section>
      )}

      {(sourceSpecific.crmNotes || sourceSpecific.calendarDescription) && (
        <section>
          <h3>Source-specific text — deliberately not reconciled</h3>
          {sourceSpecific.crmNotes && (
            <p className="prose">
              <span className="source-tag">CRM notes · {sourceSpecific.crmNotes.recordId}</span>
              {sourceSpecific.crmNotes.value}
            </p>
          )}
          {sourceSpecific.calendarDescription && (
            <p className="prose">
              <span className="source-tag">Calendar description · {sourceSpecific.calendarDescription.recordId}</span>
              {sourceSpecific.calendarDescription.value}
            </p>
          )}
        </section>
      )}

      <section>
        <h3>Lineage and data quality</h3>
        <p className="prose">
          Built from {lineage.sourceRecords.map((record) => record.recordId).join(' and ')}.
        </p>
        {lineage.relationships.map((relationship, index) => (
          <div className="notice" key={index}>
            <strong>{relationship.kind.replace(/_/g, ' ')}</strong>
            <span>{relationship.detail}</span>
          </div>
        ))}
        {dataQuality.repairs.map((repair, index) => (
          <div className="notice" key={`repair-${index}`}>
            <strong>
              {repair.recordId} · {repair.field} · {repair.rule.replace(/_/g, ' ')}
            </strong>
            <span>
              <code>{JSON.stringify(repair.rawValue)}</code> → <code>{JSON.stringify(repair.repairedValue)}</code>
              {' — '}
              {repair.detail}
            </span>
          </div>
        ))}
        {dataQuality.warnings.map((warning, index) => (
          <div className="notice" key={`warning-${index}`}>
            <strong>
              {warning.recordId} · {warning.field}
            </strong>
            <span>{warning.detail}</span>
          </div>
        ))}
        {lineage.relationships.length === 0 &&
          dataQuality.repairs.length === 0 &&
          dataQuality.warnings.length === 0 && <p className="prose">Nothing to report.</p>}
      </section>
    </div>
  )
}
