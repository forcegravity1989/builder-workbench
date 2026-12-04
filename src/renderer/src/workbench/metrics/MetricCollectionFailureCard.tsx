import { ErrorDetails } from '../error-feedback'
import { metricFailureGuidance, type MetricCollectionFailure } from './metric-failure-guidance'
import './metric-evidence.css'

/**
 * A failure card, not a single text line: each failed metric shows a human
 * reason plus a next step, with the raw collector diagnostic behind an
 * expandable detail. #838
 */
export function MetricCollectionFailureCard({
  failures,
  className = 'wb-metric-failure-card'
}: {
  failures: readonly MetricCollectionFailure[]
  className?: string
}) {
  if (failures.length === 0) {
    return null
  }
  return (
    <section className={className} role="alert" aria-live="assertive">
      <header className="wb-metric-failure-head">
        <strong>指标采集失败</strong>
        <span>{failures.length} 项</span>
      </header>
      <ul className="wb-metric-failure-list">
        {failures.map((failure, index) => {
          const guidance = metricFailureGuidance(failure.reason)
          return (
            <li
              key={`${failure.name ?? 'metric'}-${failure.reason.code}-${index}`}
              className="wb-metric-failure-item"
            >
              <dl>
                <dt>{failure.name ?? '指标'} · 原因</dt>
                <dd>{guidance.summary}</dd>
                <dt>下一步</dt>
                <dd>{guidance.nextStep}</dd>
              </dl>
              <ErrorDetails summary="技术详情" detail={failure.reason.message} />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
