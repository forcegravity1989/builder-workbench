import type { AppState } from '../../../types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { ORCA_BROWSER_BLANK_URL } from '../../../../../../shared/browser/browser-blank-page'
import { isW3SessionUrl } from '../../../../../../shared/w3-account'
import {
  getW3LocalBrowserDefault,
  type W3LocalBrowserDefault
} from '@/lib/w3-local-browser-default'
import { getResourceExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { findPage, findWorkspace } from '../pages/browser-page-records'
import { planNewBrowserTabProfile } from './browser-new-tab-profile'

// Only ordinary tabs opened blank in this window may choose a profile at first navigation.
const initialNavigations = new Map<string, { onSuperseded?: () => void }>()

export function isBlankBrowserUrl(url: string): boolean {
  return url === 'about:blank' || url === ORCA_BROWSER_BLANK_URL
}

function followsLocalDefault(state: AppState, worktreeId: string): boolean {
  if (getResourceExecutionHostIdForWorktree(state, worktreeId) !== LOCAL_EXECUTION_HOST_ID) {
    return false
  }
  const plan = planNewBrowserTabProfile(state, worktreeId, LOCAL_EXECUTION_HOST_ID)
  return plan.kind === 'profile' && !plan.fromRepoPick
}

export function allowW3InitialNavigation(
  state: AppState,
  worktreeId: string,
  pageId: string,
  url: string
): void {
  if (isBlankBrowserUrl(url) && followsLocalDefault(state, worktreeId)) {
    initialNavigations.set(pageId, {})
  }
}

export function discardW3InitialNavigation(pageId: string): void {
  initialNavigations.delete(pageId)
}

export function supersedeW3InitialNavigation(pageId: string): void {
  const initial = initialNavigations.get(pageId)
  discardW3InitialNavigation(pageId)
  initial?.onSuperseded?.()
}

export function routeW3InitialAddressSubmission(
  get: () => AppState,
  pageId: string,
  url: string,
  navigate: (partition: string) => void,
  onBlocked: (reason: 'switching' | 'failed' | 'superseded') => void
): boolean {
  const initial = initialNavigations.get(pageId)
  if (!initial) {
    return false
  }
  if (initial.onSuperseded) {
    onBlocked('switching')
    return true
  }
  const state = get()
  const page = findPage(state.browserPagesByWorkspace, pageId)
  const tab = page && findWorkspace(state.browserTabsByWorktree, page.workspaceId)
  const profile = isW3SessionUrl(url) && getW3LocalBrowserDefault()
  if (
    !profile ||
    !page ||
    !tab ||
    !isBlankBrowserUrl(page.url) ||
    page.docLocation ||
    page.browserRuntimeEnvironmentId ||
    state.browserPagesByWorkspace[tab.id]?.length !== 1 ||
    !followsLocalDefault(state, page.worktreeId)
  ) {
    return false
  }

  initial.onSuperseded = () => onBlocked('superseded')
  const finish = (applied: boolean): void => {
    if (initialNavigations.get(pageId) !== initial) {
      return
    }
    if (applied && canNavigate(get(), pageId, profile)) {
      discardW3InitialNavigation(pageId)
      navigate(profile.sessionPartition)
    } else {
      delete initial.onSuperseded
      onBlocked('failed')
    }
  }
  state.switchBrowserTabProfile(tab.id, profile.sessionProfileId, profile.sessionPartition, finish)
  return true
}

function canNavigate(state: AppState, pageId: string, profile: W3LocalBrowserDefault): boolean {
  const trusted = getW3LocalBrowserDefault()
  const page = findPage(state.browserPagesByWorkspace, pageId)
  const tab = page && findWorkspace(state.browserTabsByWorktree, page.workspaceId)
  return (
    trusted?.sessionProfileId === profile.sessionProfileId &&
    trusted.sessionPartition === profile.sessionPartition &&
    !!tab &&
    !!page &&
    state.browserPagesByWorkspace[tab.id]?.length === 1 &&
    !page.docLocation &&
    !page.browserRuntimeEnvironmentId &&
    isBlankBrowserUrl(page.url) &&
    tab.sessionProfileId === profile.sessionProfileId &&
    tab.sessionPartition === profile.sessionPartition &&
    followsLocalDefault(state, page.worktreeId)
  )
}
