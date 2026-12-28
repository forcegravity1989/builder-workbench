import { toast } from 'sonner'
import { authorizeJianmu } from '../internal-accounts/use-internal-account-link'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  ModelConnectionOverview,
  ModelConnectionResult,
  PreparedProviderKey,
  ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'

type Editor = {
  provider: ProviderSummary | null
  key: PreparedProviderKey | null
  refreshing?: 'cached'
}
type RowRead = 'pending' | 'failed'

function readKey(provider: ProviderSummary) {
  return modelConnectionCall((api) =>
    api.readProviderKey({ id: provider.id, expectedRevision: provider.revision })
  )
}

export function useModelProviderEditor(
  reload: () => Promise<ModelConnectionResult<ModelConnectionOverview>>
) {
  const [editor, setEditor] = useState<Editor | null>(null)
  const [rowReads, setRowReads] = useState<Record<string, RowRead | undefined>>({})
  const opening = useRef<{ builtIn: boolean } | null>(null)
  const refreshing = useRef<symbol | null>(null)

  useEffect(() => {
    const unsubscribe = window.api?.agentModelConnection?.onProviderKeysChanged((id) => {
      if (id === null) {
        if (opening.current?.builtIn) {
          opening.current = null
        }
        refreshing.current = null
        setEditor((current) =>
          current?.provider?.builtIn ? { provider: current.provider, key: null } : current
        )
      } else {
        setEditor((current) =>
          current?.provider?.builtIn && current.provider.id === id && current.key
            ? { provider: current.provider, key: null }
            : current
        )
      }
    })
    return () => {
      unsubscribe?.()
      opening.current = null
    }
  }, [])

  const provider = editor?.provider
  useLayoutEffect(() => {
    if (provider?.builtIn !== 'ready') {
      return
    }
    const currentProvider = provider
    function hide(): void {
      refreshing.current = null
      setEditor((current) =>
        current?.provider === currentProvider
          ? { ...current, key: null, refreshing: undefined }
          : current
      )
    }
    function focus(): void {
      if (refreshing.current) {
        return
      }
      const request = Symbol()
      refreshing.current = request
      setEditor((current) =>
        current?.provider === currentProvider
          ? { ...current, key: null, refreshing: 'cached' }
          : current
      )
      void readKey(currentProvider).then((result) => {
        if (refreshing.current === request) {
          refreshing.current = null
          setEditor((current) =>
            current?.provider === currentProvider
              ? {
                  provider: currentProvider,
                  key: result.ok ? result.value : null
                }
              : current
          )
        }
      })
    }
    window.addEventListener('blur', hide)
    window.addEventListener('focus', focus)
    return () => {
      refreshing.current = null
      window.removeEventListener('blur', hide)
      window.removeEventListener('focus', focus)
    }
  }, [provider])

  function setRow(id: string, status?: RowRead): void {
    setRowReads((current) => ({ ...current, [id]: status }))
  }

  async function open(next: ProviderSummary | null): Promise<void> {
    const request = { builtIn: Boolean(next?.builtIn) }
    opening.current = request
    if (!next || (next.builtIn && next.builtIn !== 'ready') || next.keyConfigured === false) {
      setEditor({ provider: next, key: null })
      return
    }
    const result = await readKey(next)
    if (opening.current !== request) {
      setRow(next.id)
      return
    }
    if (!result.ok) {
      const overview = await reload()
      const current = overview.ok && overview.value.providers.find(({ id }) => id === next.id)
      const rowHasCurrentState = current && (current.builtIn || current.revision !== next.revision)
      setRow(next.id, opening.current === request && !rowHasCurrentState ? 'failed' : undefined)
      return
    }
    setRow(next.id)
    setEditor({
      provider: next,
      key: next.builtIn && !document.hasFocus() ? null : result.value
    })
  }

  async function retry(provider: ProviderSummary): Promise<void> {
    setRow(provider.id, 'pending')
    if (provider.builtIn) {
      if (provider.builtIn !== 'ready') {
        const failure = await authorizeJianmu()
        if (failure) {
          toast.error(failure)
          setRow(provider.id)
          return
        }
      }
      await modelConnectionCall((api) => api.retryProviderKey(provider.id))
    }
    const result = await reload()
    setRow(provider.id, result.ok ? undefined : 'failed')
  }

  function close(): void {
    opening.current = null
    refreshing.current = null
    setEditor(null)
  }

  return { editor, rowReads, open, retry, close }
}
