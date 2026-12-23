import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, Trash2, Upload } from 'lucide-react'
import {
  formatCertificateFingerprint,
  type BrowserTrustedCertificateListItem
} from '../../../../../shared/browser/certificate-trust/browser-trusted-certificate-types'
import { Button } from '../../ui/button'
import { Label } from '../../ui/label'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { getBrowserTrustedCertificatesSearchEntry } from './browser-trusted-certificates-search'
import { useTranslate } from '@/i18n/use-translate'

function formatCertDate(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) {
    return iso
  }
  return new Date(parsed).toISOString().slice(0, 10)
}

export function BrowserTrustedCertificatesSetting(): React.JSX.Element {
  const t = useTranslate()
  const searchEntry = getBrowserTrustedCertificatesSearchEntry()
  const [entries, setEntries] = useState<BrowserTrustedCertificateListItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'error'
    text: string
  } | null>(null)

  const refreshList = useCallback(async () => {
    try {
      const next = await window.api.browser.trustedCertificatesList()
      setEntries(next)
    } catch {
      setEntries([])
    }
  }, [])

  useEffect(() => {
    let disposed = false
    void window.api.browser
      .trustedCertificatesList()
      .then((next) => {
        if (!disposed) {
          setEntries(next)
        }
      })
      .catch(() => {
        if (!disposed) {
          setEntries([])
        }
      })
    return () => {
      disposed = true
    }
  }, [])

  const handleImport = async (): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    setStatusMessage(null)
    try {
      const result = await window.api.browser.trustedCertificatesImport()
      if (!result.ok) {
        if (!result.canceled) {
          setStatusMessage({
            kind: 'error',
            text:
              result.reason === 'invalid-certificate'
                ? t(
                    'settings.browser.trustedCertificates.importInvalid',
                    'Could not parse any valid X.509 certificate from the selected file (.crt / .cer / .pem).'
                  )
                : t(
                    'settings.browser.trustedCertificates.importFailed',
                    'Could not read the selected certificate file.'
                  )
          })
        }
        return
      }
      setEntries(result.entries)
      if (result.added.length > 0) {
        setStatusMessage({
          kind: 'info',
          text: t(
            'settings.browser.trustedCertificates.importAdded',
            'Imported {{count}} certificate(s).',
            { count: result.added.length }
          )
        })
      } else if (result.skippedDuplicates > 0) {
        setStatusMessage({
          kind: 'info',
          text: t(
            'settings.browser.trustedCertificates.importDuplicate',
            'The selected certificate is already trusted.'
          )
        })
      }
    } catch {
      setStatusMessage({
        kind: 'error',
        text: t(
          'settings.browser.trustedCertificates.importFailed',
          'Could not read the selected certificate file.'
        )
      })
    } finally {
      setBusy(false)
    }
  }

  const handleRevoke = async (id: string): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    setStatusMessage(null)
    try {
      const result = await window.api.browser.trustedCertificatesRevoke({ id })
      if (result.ok) {
        setEntries(result.entries)
      } else {
        await refreshList()
      }
    } catch {
      await refreshList()
    } finally {
      setBusy(false)
    }
  }

  return (
    <SearchableSetting
      id="browser-trusted-certificates"
      {...searchEntry}
      className="@container/trusted-certs space-y-3 py-3"
    >
      <div className="flex flex-col gap-x-3 gap-y-2 @[26rem]/trusted-certs:flex-row @[26rem]/trusted-certs:items-center @[26rem]/trusted-certs:justify-between">
        <div className="min-w-0 flex-1 space-y-0.5">
          <Label className="block wrap-break-word">{searchEntry.title}</Label>
          <p className="text-xs text-muted-foreground">{searchEntry.description}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          data-testid="browser-trusted-certificates-import"
          onClick={() => void handleImport()}
          className="shrink-0 self-start @[26rem]/trusted-certs:self-auto"
        >
          <Upload className="size-3.5" />
          {t('settings.browser.trustedCertificates.importButton', 'Import certificate')}
        </Button>
      </div>

      {statusMessage ? (
        <p
          role={statusMessage.kind === 'error' ? 'alert' : 'status'}
          data-testid="browser-trusted-certificates-status"
          className={
            statusMessage.kind === 'error'
              ? 'text-xs text-destructive'
              : 'text-xs text-muted-foreground'
          }
        >
          {statusMessage.text}
        </p>
      ) : null}

      {entries?.length === 0 ? (
        <p
          data-testid="browser-trusted-certificates-empty"
          className="text-xs text-muted-foreground"
        >
          {t(
            'settings.browser.trustedCertificates.empty',
            'No trusted certificates yet. Trust a certificate from the security warning page or import a .crt, .cer, or .pem file.'
          )}
        </p>
      ) : null}

      {entries && entries.length > 0 ? (
        <div data-testid="browser-trusted-certificates-list" className="space-y-2">
          {entries.map((entry) => (
            <div
              key={entry.id}
              data-testid="browser-trusted-certificate-row"
              data-certificate-id={entry.id}
              className="flex flex-col gap-2 rounded-md border border-border/70 px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ShieldCheck className="size-3.5 shrink-0 text-status-success" />
                  <span className="truncate text-sm font-medium text-foreground">
                    {entry.host || entry.subjectName}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {entry.kind === 'ca'
                      ? t('settings.browser.trustedCertificates.kindCa', 'CA certificate')
                      : t('settings.browser.trustedCertificates.kindSite', 'Site certificate')}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {entry.source === 'imported'
                      ? t('settings.browser.trustedCertificates.sourceImported', 'Imported')
                      : t(
                          'settings.browser.trustedCertificates.sourceInterstitial',
                          'Trusted from warning'
                        )}
                  </span>
                </div>
                <div className="space-y-0.5 text-xs text-muted-foreground">
                  <p className="break-all">
                    {t(
                      'settings.browser.trustedCertificates.subjectAndIssuer',
                      'Subject: {{subject}} · Issuer: {{issuer}}',
                      {
                        subject: entry.subjectName,
                        issuer: entry.issuerName
                      }
                    )}
                  </p>
                  <p className="font-mono text-[11px] break-all">
                    {t(
                      'settings.browser.trustedCertificates.fingerprint',
                      'SHA-256: {{fingerprint}}',
                      {
                        fingerprint: formatCertificateFingerprint(entry.fingerprintSha256)
                      }
                    )}
                  </p>
                  <p className="font-mono text-[11px]">
                    {t(
                      'settings.browser.trustedCertificates.validity',
                      'Valid: {{from}} ~ {{to}}',
                      {
                        from: formatCertDate(entry.validFrom),
                        to: formatCertDate(entry.validTo)
                      }
                    )}
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                data-testid="browser-trusted-certificate-revoke"
                onClick={() => void handleRevoke(entry.id)}
                className="shrink-0 self-start"
              >
                <Trash2 className="size-3.5" />
                {t('settings.browser.trustedCertificates.revokeButton', 'Revoke')}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </SearchableSetting>
  )
}
