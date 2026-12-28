export type BrowserCertificateSummary = {
  subjectName: string
  issuerName: string
  fingerprintSha256: string
  validFrom: string
  validTo: string
  isCa: boolean
}

export type BrowserTrustedCertificateKind = 'site' | 'ca'

export type BrowserTrustedCertificateSource = 'interstitial' | 'imported'

export type BrowserTrustedCertificateRecord = {
  id: string
  kind: BrowserTrustedCertificateKind
  source: BrowserTrustedCertificateSource
  fingerprintSha256: string
  subjectName: string
  issuerName: string
  host: string | null
  validFrom: string
  validTo: string
  addedAt: number
  pem: string
}

export type BrowserTrustedCertificateListItem = Omit<BrowserTrustedCertificateRecord, 'pem'>

export type BrowserTrustedCertificateImportResult =
  | {
      ok: true
      added: BrowserTrustedCertificateListItem[]
      skippedDuplicates: number
      entries: BrowserTrustedCertificateListItem[]
    }
  | {
      ok: false
      canceled?: boolean
      reason: 'canceled' | 'invalid-certificate' | 'read-failed' | 'unavailable'
      message?: string
    }

export type BrowserTrustedCertificateRevokeResult = {
  ok: boolean
  removed: boolean
  entries: BrowserTrustedCertificateListItem[]
}

export function formatCertificateFingerprint(sha256Hex: string): string {
  const clean = sha256Hex.replace(/[^a-fA-F0-9]/g, '').toUpperCase()
  const pairs = clean.match(/.{1,2}/g)
  return pairs ? pairs.join(':') : clean
}
