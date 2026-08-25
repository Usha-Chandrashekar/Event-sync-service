import type { MatchSignal, ReviewReason } from '../../server/model/types'

/**
 * Confidence and coverage are ALWAYS shown together.
 *
 * Publishing "100% confident" while hiding that only 30% of the evidence weight
 * applied would overstate what the engine knows. "All five signals agreed" and
 * "the only signal I had happened to agree" are different claims, and a reader
 * cannot tell them apart from confidence alone.
 */
export function EvidenceBar({
  confidence,
  coverage,
  signals,
  reviewReasons,
}: {
  confidence?: number
  coverage?: number
  signals: MatchSignal[]
  reviewReasons: ReviewReason[]
}) {
  if (confidence === undefined || coverage === undefined) {
    return <p className="prose">Only one source contributed to this meeting, so there is nothing to match against.</p>
  }

  return (
    <>
      <div className="evidence">
        <Metric label="Match confidence" hint="how well the available evidence agrees" value={confidence} />
        <Metric label="Evidence coverage" hint="how much evidence existed at all" value={coverage} low={coverage < 0.5} />
      </div>

      {reviewReasons.map((reason, index) => (
        <div className="notice" key={index}>
          <strong>{reason.kind.replace(/_/g, ' ')}</strong>
          <span>{reason.detail}</span>
        </div>
      ))}

      <table>
        <thead>
          <tr>
            <th>Signal</th>
            <th className="num">Weight</th>
            <th className="num">Similarity</th>
            <th>What the engine saw</th>
          </tr>
        </thead>
        <tbody>
          {signals.map((signal) => (
            <tr key={signal.name}>
              <td>{signal.name}</td>
              <td className="num">{signal.weight.toFixed(2)}</td>
              <td className="num">
                {signal.similarity === null ? (
                  <span className="na" title="Not applicable: excluded from both confidence and coverage">
                    n/a
                  </span>
                ) : (
                  signal.similarity.toFixed(2)
                )}
              </td>
              <td className="prose">{signal.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function Metric({ label, hint, value, low }: { label: string; hint: string; value: number; low?: boolean }) {
  return (
    <div className="metric">
      <div className="metric-label">
        <span>{label}</span>
        <span>{(value * 100).toFixed(0)}%</span>
      </div>
      <div className={low ? 'bar low' : 'bar'}>
        <span style={{ width: `${Math.round(value * 100)}%` }} />
      </div>
      <div className="obs">{hint}</div>
    </div>
  )
}
