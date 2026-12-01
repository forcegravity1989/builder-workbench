import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type {
  AutomationRemovalPreviewItem,
  AutomationRemovalPreviewResult
} from '../../../../shared/automation-removal-preview'

/**
 * Fetch the automations a confirmed removal will cascade-delete, keyed by request
 * identity so reopening the dialog for a different target refetches. A failed check
 * is surfaced as `error` (Unknown), never as an empty "nothing affected" list, so the
 * user never confirms a cascade they could not see (#754, iron rule b).
 */
export function useAutomationRemovalPreview(
  key: string | null,
  load: () => Promise<AutomationRemovalPreviewResult>
): { automations: AutomationRemovalPreviewItem[]; loading: boolean; error: boolean } {
  const [automations, setAutomations] = useState<AutomationRemovalPreviewItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const loadRef = useRef(load)
  // Why: sync the latest loader in an effect (not during render) so the keyed fetch
  // below reads the current closure without a render-phase ref mutation (#754).
  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    if (!key) {
      setAutomations([])
      setLoading(false)
      setError(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(false)
    loadRef.current().then(
      (result) => {
        if (cancelled) {
          return
        }
        // Why: a paired web fallback can resolve a non-conforming value the catch cannot
        // intercept; guard the shape so a missing array reads as Unknown, not a crash (#754).
        const items = Array.isArray(result?.automations) ? result.automations : null
        setAutomations(items ?? [])
        setError(items === null || Boolean(result?.error))
        setLoading(false)
      },
      () => {
        if (!cancelled) {
          setAutomations([])
          setError(true)
          setLoading(false)
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [key])

  return { automations, loading, error }
}

export function AutomationRemovalPreviewList({
  automations,
  loading,
  error = false
}: {
  automations: AutomationRemovalPreviewItem[]
  loading: boolean
  error?: boolean
}): React.JSX.Element | null {
  if (loading) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        {translate(
          'auto.components.automations.AutomationRemovalPreview.checking',
          'Checking affected automations…'
        )}
      </div>
    )
  }
  if (automations.length === 0) {
    // Why: no data is Unknown, not green. A failed check must not look like "nothing will
    // be deleted" — the removal still cascades, so say the check failed (#754, iron rule b).
    return error ? (
      <div className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
        <AlertTriangle className="mt-0.5 size-3 shrink-0" />
        <span>
          {translate(
            'auto.components.automations.AutomationRemovalPreview.unavailable',
            'Could not check which automations will be deleted. The removal still deletes the affected automations.'
          )}
        </span>
      </div>
    ) : null
  }
  return (
    <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs">
      <div className="font-medium text-foreground">
        {translate(
          'auto.components.automations.AutomationRemovalPreview.heading',
          'These automations will also be deleted:'
        )}
      </div>
      <ul className="mt-1 list-disc pl-4 text-muted-foreground">
        {automations.map((automation) => (
          <li key={automation.id} className="break-all">
            {automation.name}
          </li>
        ))}
      </ul>
      {error ? (
        <div className="mt-1.5 flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <span>
            {translate(
              'auto.components.automations.AutomationRemovalPreview.partial',
              'Some automations could not be checked; this list may be incomplete.'
            )}
          </span>
        </div>
      ) : null}
    </div>
  )
}
