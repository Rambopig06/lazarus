import type { DeathCertificate, RepoMeta } from '../lib/types.ts'

const CONFIDENCE_TEXT = {
  high: 'Should rise cleanly',
  medium: 'Will probably rise',
  low: 'Needs a helping hand',
} as const

export function CertificatePanel({
  certificate,
  meta,
  pythonVersion,
  packageCount,
}: {
  certificate: DeathCertificate
  meta: RepoMeta
  pythonVersion: string
  packageCount: number
}) {
  const blockers = certificate.items.filter((i) => i.severity === 'blocker')
  const warnings = certificate.items.filter((i) => i.severity === 'warning')
  const date = meta.timeOfDeath.slice(0, 10)

  return (
    <section className="card cert" aria-labelledby="cert-title">
      <div className="panel-head">
        <h2 id="cert-title">Death certificate</h2>
        <span className={`badge conf-${certificate.overallConfidence}`}>
          {certificate.overallConfidence.toUpperCase()} · {CONFIDENCE_TEXT[certificate.overallConfidence]}
        </span>
      </div>

      <dl className="facts">
        <div>
          <dt>Deceased</dt>
          <dd>
            {meta.owner}/{meta.repo}
          </dd>
        </div>
        <div>
          <dt>Time of death</dt>
          <dd>{date}</dd>
        </div>
        <div>
          <dt>Python of the era</dt>
          <dd>{pythonVersion}</dd>
        </div>
        <div>
          <dt>Packages pinned</dt>
          <dd>{packageCount}</dd>
        </div>
        <div>
          <dt>Last commit</dt>
          <dd>
            <code>{meta.headSha.slice(0, 7)}</code>
          </dd>
        </div>
      </dl>

      {blockers.length > 0 && (
        <div className="banner warn" role="status">
          <strong>{blockers.length} blocker{blockers.length > 1 ? 's' : ''}:</strong> this kit will not build
          without a manual fix.
        </div>
      )}

      {certificate.items.length === 0 ? (
        <p className="ok">No known causes of death. Every dependency existed on the day it died.</p>
      ) : (
        <ul className="items">
          {[...blockers, ...warnings].map((item, i) => (
            <li key={i} className="item">
              <span className={`sev ${item.severity}`}>{item.severity}</span>
              <div>
                <p className="item-title">
                  {item.package ? <code>{item.package}</code> : null} <span className="muted small">{item.reason}</span>
                </p>
                <p className="small">{item.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
