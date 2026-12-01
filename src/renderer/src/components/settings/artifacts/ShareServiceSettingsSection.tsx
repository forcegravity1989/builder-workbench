import { useCallback, useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import {
  getShareEndpoint,
  setShareEndpoint,
  ShareLinkError
} from '@/components/artifacts/share-server-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/**
 * Lets an operator point sharing at the team's self-hosted `services/bw-share`. Sharing never asks
 * for an Orca account: the host publishes to this address and mints a per-device token on its own.
 * The compiled default keeps working untouched, so the field starts filled with whatever the next
 * share will actually use.
 */
export function ShareServiceSettingsSection(): React.JSX.Element {
  const [serverUrl, setServerUrl] = useState('')
  const [enrollKey, setEnrollKey] = useState('')
  const [isDefault, setIsDefault] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    getShareEndpoint()
      .then((endpoint) => {
        if (cancelled) {
          return
        }
        setServerUrl(endpoint.serverUrl)
        setEnrollKey(endpoint.enrollKey)
        setIsDefault(endpoint.isDefault)
        setLoaded(true)
      })
      .catch((error: unknown) => {
        console.error('Failed to load share endpoint:', error)
        if (cancelled) {
          return
        }
        setLoadError(
          error instanceof ShareLinkError
            ? error.message
            : translate(
                'auto.components.settings.artifacts.shareServiceLoadFailed',
                'Could not load the share service settings.'
              )
        )
      })
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  const save = useCallback(async (): Promise<void> => {
    setSaving(true)
    setSaveError(null)
    setSaved(false)
    try {
      const endpoint = await setShareEndpoint({ serverUrl, enrollKey })
      setServerUrl(endpoint.serverUrl)
      setEnrollKey(endpoint.enrollKey)
      setIsDefault(endpoint.isDefault)
      setSaved(true)
    } catch (error) {
      console.error('Failed to save share endpoint:', error)
      setSaveError(
        error instanceof ShareLinkError
          ? error.message
          : translate(
              'auto.components.settings.artifacts.shareServiceSaveFailed',
              'Could not save the share service settings.'
            )
      )
    } finally {
      setSaving(false)
    }
  }, [serverUrl, enrollKey])

  return (
    <section className="space-y-4 py-5">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          {translate('auto.components.settings.artifacts.shareServiceTitle', 'Share service')}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {translate(
            'auto.components.settings.artifacts.shareServiceDescription',
            "Artifacts publish to your team's self-hosted share server. Sharing never uses an Orca account — enter the address your team deployed."
          )}
        </p>
      </div>

      {loadError ? (
        <div className="space-y-2">
          <p className="text-xs text-destructive">{loadError}</p>
          <Button variant="outline" size="xs" onClick={() => setReloadToken((token) => token + 1)}>
            {translate('auto.components.settings.artifacts.shareServiceRetry', 'Try again')}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label variant="settings" htmlFor="share-service-url">
              {translate(
                'auto.components.settings.artifacts.shareServiceUrlLabel',
                'Server address'
              )}
            </Label>
            <Input
              id="share-service-url"
              value={serverUrl}
              disabled={!loaded || saving}
              spellCheck={false}
              autoComplete="off"
              placeholder={translate(
                'auto.components.settings.artifacts.shareServiceUrlPlaceholder',
                'http://share.example.internal:8787'
              )}
              onChange={(event) => setServerUrl(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {isDefault
                ? translate(
                    'auto.components.settings.artifacts.shareServiceUrlDefaultHint',
                    'Using the built-in default. Enter your team server to override it.'
                  )
                : translate(
                    'auto.components.settings.artifacts.shareServiceUrlCustomHint',
                    "Publishing to your team's server."
                  )}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label variant="settings" htmlFor="share-service-enroll-key">
              {translate(
                'auto.components.settings.artifacts.shareServiceEnrollKeyLabel',
                'Enrollment key (optional)'
              )}
            </Label>
            <Input
              id="share-service-enroll-key"
              value={enrollKey}
              disabled={!loaded || saving}
              spellCheck={false}
              autoComplete="off"
              placeholder={translate(
                'auto.components.settings.artifacts.shareServiceEnrollKeyPlaceholder',
                'Must match the server'
              )}
              onChange={(event) => setEnrollKey(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={!loaded || saving} onClick={() => void save()}>
              {saving
                ? translate('auto.components.settings.artifacts.shareServiceSaving', 'Saving…')
                : translate('auto.components.settings.artifacts.shareServiceSave', 'Save')}
            </Button>
            {saved ? (
              <span className="text-xs text-muted-foreground">
                {translate(
                  'auto.components.settings.artifacts.shareServiceSaved',
                  'Saved. The next share uses this server.'
                )}
              </span>
            ) : null}
          </div>
          {saveError ? <p className="text-xs text-destructive">{saveError}</p> : null}
        </div>
      )}
    </section>
  )
}
