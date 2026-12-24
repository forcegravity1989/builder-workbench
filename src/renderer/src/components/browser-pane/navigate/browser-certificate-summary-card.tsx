import { useTranslate } from '@/i18n/use-translate'
import {
  formatCertificateFingerprint,
  type BrowserCertificateSummary
} from '../../../../../shared/browser/certificate-trust/browser-trusted-certificate-types'

function formatCertDate(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) {
    return iso
  }
  return new Date(parsed).toISOString().slice(0, 10)
}

export function BrowserCertificateSummaryCard({
  displayHost,
  certificate
}: {
  displayHost: string
  certificate: BrowserCertificateSummary
}): React.JSX.Element {
  const t = useTranslate()
  const validRange = `${formatCertDate(certificate.validFrom)} ~ ${formatCertDate(certificate.validTo)}`
  const fingerprint = formatCertificateFingerprint(certificate.fingerprintSha256)

  return (
    <dl
      data-testid="browser-certificate-summary"
      className="mt-4 space-y-1.5 rounded-md border border-border/70 bg-muted/30 px-3 py-2.5 text-xs"
    >
      <div className="flex flex-wrap gap-x-2">
        <dt className="shrink-0 font-medium text-foreground">
          {t('browser.loadFailure.certificateHost', 'Domain / Subject')}:
        </dt>
        <dd className="min-w-0 break-all text-muted-foreground">
          {certificate.subjectName || displayHost}
        </dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="shrink-0 font-medium text-foreground">
          {t('browser.loadFailure.certificateIssuer', 'Issuer')}:
        </dt>
        <dd className="min-w-0 break-all text-muted-foreground">{certificate.issuerName}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="shrink-0 font-medium text-foreground">
          {t('browser.loadFailure.certificateValidity', 'Valid period')}:
        </dt>
        <dd className="min-w-0 font-mono text-muted-foreground">{validRange}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="shrink-0 font-medium text-foreground">
          {t('browser.loadFailure.certificateFingerprint', 'SHA-256 fingerprint')}:
        </dt>
        <dd className="min-w-0 font-mono break-all text-muted-foreground">{fingerprint}</dd>
      </div>
    </dl>
  )
}
