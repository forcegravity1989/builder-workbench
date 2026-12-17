import { useContext } from 'react'
import { useAppStore } from '@/store/index'
import { getLocalPreflightContext } from '@/runtime/hosts/preflight/local-preflight-context'
import { localPreflightContextKey } from '@/runtime/hosts/preflight/local-preflight-context-key'
import { DesktopIntegrationPreflightContext } from './desktop-integration-preflight'
import type { PreflightStatus } from '../../../../../preload/api/preflight/preflight-api'

/** The preflight facts an integration status derivation reads. */
export type IntegrationPreflightStatusFacts = {
  preflightStatus: PreflightStatus | null
  preflightStatusChecked: boolean
  preflightStatusContextKey: string | null
  preflightStatusError: string | null
  preflightStatusLoading: boolean
  expectedPreflightContextKey: string
}

// Desktop facts are local by construction, so this sentinel makes key equality prove "current".
const DESKTOP_LOCAL_PREFLIGHT_CONTEXT_KEY = 'workbench-desktop-local'

/**
 * Why (BW #836): the Workbench desktop's integration status must describe this machine's CLIs.
 * Under `DesktopIntegrationPreflightProvider` we read the provider's local `preflight.check`
 * snapshot; everywhere else (Orca shell, hosted web client) we keep the store preflight, which
 * legitimately routes by the focused workspace owner.
 */
export function useIntegrationPreflightStatusFacts(): IntegrationPreflightStatusFacts {
  const desktop = useContext(DesktopIntegrationPreflightContext)
  const storeStatus = useAppStore((s) => s.preflightStatus)
  const storeChecked = useAppStore((s) => s.preflightStatusChecked)
  const storeContextKey = useAppStore((s) => s.preflightStatusContextKey)
  const storeError = useAppStore((s) => s.preflightStatusError)
  const storeLoading = useAppStore((s) => s.preflightStatusLoading)
  const storeExpectedContextKey = useAppStore((s) =>
    localPreflightContextKey(getLocalPreflightContext(s))
  )

  if (desktop) {
    return {
      preflightStatus: desktop.status,
      preflightStatusChecked: desktop.status !== null,
      preflightStatusContextKey: DESKTOP_LOCAL_PREFLIGHT_CONTEXT_KEY,
      preflightStatusError: desktop.unavailable ? 'desktop-preflight-unavailable' : null,
      preflightStatusLoading: desktop.status === null && !desktop.unavailable,
      expectedPreflightContextKey: DESKTOP_LOCAL_PREFLIGHT_CONTEXT_KEY
    }
  }

  return {
    preflightStatus: storeStatus,
    preflightStatusChecked: storeChecked,
    preflightStatusContextKey: storeContextKey,
    preflightStatusError: storeError,
    preflightStatusLoading: storeLoading,
    expectedPreflightContextKey: storeExpectedContextKey
  }
}
