import type {
  DerivedFieldResolution,
  FieldResolution,
  MeetingModality,
} from '../../server/model/types'

type AnyResolution =
  | FieldResolution<unknown>
  | DerivedFieldResolution<MeetingModality>

const RELATIONSHIP_LABEL: Record<string, string> = {
  equal: 'both agree',
  formatting: 'same value, worded differently',
  refinement: 'one source more specific',
  enrichment: 'filled in from one source',
  contradiction: 'sources disagree',
}

function render(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

/**
 * Every field shows the resolved value, which source won, and what each source
 * actually observed. Only a `contradiction` is badged: refinement, enrichment
 * and formatting are the sync service working, not failing.
 */
export function FieldRow({ label, field }: { label: string; field: AnyResolution }) {
  const conflict = field.conflict
  return (
    <tr>
      <td>{label}</td>
      <td>
        <div className="value">{render(field.value)}</div>
        <div className="obs">
          {field.observations.map((observation) => (
            <div key={observation.recordId}>
              <span className="source-tag">{observation.recordId}</span>
              <code>{render(observation.value)}</code>
            </div>
          ))}
        </div>
      </td>
      <td>
        <span className={conflict ? `pill ${conflict.severity}` : 'pill'}>
          {conflict ? `${conflict.severity} conflict` : RELATIONSHIP_LABEL[field.relationship]}
        </span>
        <div className="obs">from {field.resolution}</div>
      </td>
      <td className="prose">{field.detail}</td>
    </tr>
  )
}
