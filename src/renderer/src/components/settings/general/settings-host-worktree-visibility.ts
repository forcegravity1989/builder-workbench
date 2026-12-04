import { useEffect, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { defaultScopeHost } from '@/runtime/hosts/selection/default-creation-host'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { WorktreeVisibilityDefaults } from '../../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { normalizeWorktreeVisibilityDefaults } from '../../../../../shared/worktree/visibility/external-worktree-visibility'
import { readRuntimeWorktreeVisibilitySnapshot } from '@/store/slices/settings/worktree-visibility-owner-settings'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'

const HIDDEN_WORKTREE_VISIBILITY: WorktreeVisibilityDefaults = { external: 'hide' }

type VisibilityUpdate = (updates: Partial<GlobalSettings>) => Promise<void>

type HeaderWorktreeVisibility = {
  defaults: WorktreeVisibilityDefaults | undefined
  defaultsSupported: boolean
  sourceDefaultsSupported: boolean
  update: VisibilityUpdate
}

function sameTarget(left: RuntimeClientTarget, right: RuntimeClientTarget): boolean {
  if (left.kind === 'local' || right.kind === 'local') {
    return left.kind === right.kind
  }
  return left.environmentId === right.environmentId
}

function localVisibilityDefaults(
  settings: GlobalSettings | null,
  cached: WorktreeVisibilityDefaults | null | undefined
): WorktreeVisibilityDefaults {
  if (cached) {
    return cached
  }
  // Before the remote mirror is published, settings still holds this computer's rules.
  if (defaultScopeHost(settings).kind === 'local') {
    return settings?.worktreeVisibilityDefaults ?? HIDDEN_WORKTREE_VISIBILITY
  }
  return HIDDEN_WORKTREE_VISIBILITY
}

async function saveLocalVisibility(defaults: WorktreeVisibilityDefaults): Promise<void> {
  const saved = (await window.api.settings.set({
    worktreeVisibilityDefaults: defaults
  })) as GlobalSettings
  const focused = defaultScopeHost(useAppStore.getState().settings)
  useAppStore.setState((state) => ({
    settings:
      focused.kind === 'environment' && state.settings
        ? { ...saved, worktreeVisibilityDefaults: state.settings.worktreeVisibilityDefaults }
        : saved,
    worktreeVisibilityDefaultsByHost: {
      ...state.worktreeVisibilityDefaultsByHost,
      [LOCAL_EXECUTION_HOST_ID]: defaults
    }
  }))
  await useAppStore.getState().fetchAllWorktrees({ visibilityOwnerHostId: LOCAL_EXECUTION_HOST_ID })
}

async function saveRemoteVisibility(
  environmentId: string,
  defaults: WorktreeVisibilityDefaults,
  sourceDefaultsSupported: boolean
): Promise<void> {
  if (
    !sourceDefaultsSupported &&
    ('customSources' in defaults || 'sourcePreferences' in defaults)
  ) {
    throw new Error('Update this server to configure source defaults.')
  }
  const result = await callRuntimeRpc<{ settings: Partial<GlobalSettings> }>(
    { kind: 'environment', environmentId },
    'settings.update',
    { worktreeVisibilityDefaults: defaults },
    { timeoutMs: 15_000 }
  )
  const saved =
    normalizeWorktreeVisibilityDefaults(result.settings.worktreeVisibilityDefaults) ?? defaults
  const hostId = toRuntimeExecutionHostId(environmentId)
  useAppStore.setState((state) => {
    const focused = defaultScopeHost(state.settings)
    const mirror =
      focused.kind === 'environment' && focused.environmentId === environmentId
    return {
      settings:
        mirror && state.settings
          ? { ...state.settings, worktreeVisibilityDefaults: saved }
          : state.settings,
      worktreeVisibilityDefaultsByHost: {
        ...state.worktreeVisibilityDefaultsByHost,
        [hostId]: saved
      }
    }
  })
  await useAppStore.getState().fetchAllWorktrees({ visibilityOwnerHostId: hostId })
}

/** Worktree rules for the settings header host. The new-projects host keeps its own mirror. */
export function useSettingsHostWorktreeVisibility(
  hostScope: SettingsHostScope,
  updateFocused: VisibilityUpdate
): HeaderWorktreeVisibility {
  const settings = useAppStore((state) => state.settings)
  const defaultsByHost = useAppStore((state) => state.worktreeVisibilityDefaultsByHost)
  const supportedRuntimeId = useAppStore(
    (state) => state.worktreeVisibilityDefaultsSupportedRuntimeEnvironmentId
  )
  const sourceSupportedRuntimeId = useAppStore(
    (state) => state.worktreeVisibilitySourceDefaultsSupportedRuntimeEnvironmentId
  )
  const focused = defaultScopeHost(settings)
  const target = hostScope.target
  const focusedMatch = hostScope.available && sameTarget(target, focused)
  const otherEnvironmentId =
    hostScope.available && !focusedMatch && target.kind === 'environment'
      ? target.environmentId
      : null
  const [loaded, setLoaded] = useState<{
    environmentId: string
    defaults: WorktreeVisibilityDefaults | null | undefined
    sourceDefaultsSupported: boolean
  } | null>(null)

  useEffect(() => {
    if (!otherEnvironmentId) {
      return
    }
    let current = true
    void readRuntimeWorktreeVisibilitySnapshot(otherEnvironmentId).then((snapshot) => {
      if (current) {
        setLoaded({ environmentId: otherEnvironmentId, ...snapshot })
      }
    })
    return () => {
      current = false
    }
  }, [otherEnvironmentId])

  if (!hostScope.available) {
    return {
      defaults: undefined,
      defaultsSupported: false,
      sourceDefaultsSupported: false,
      update: async () => {
        throw new Error('This server is no longer saved.')
      }
    }
  }

  if (focusedMatch) {
    const defaultsSupported = target.kind === 'local' || target.environmentId === supportedRuntimeId
    const sourceDefaultsSupported =
      defaultsSupported &&
      (target.kind === 'local' || target.environmentId === sourceSupportedRuntimeId)
    return {
      defaults: settings?.worktreeVisibilityDefaults,
      defaultsSupported,
      sourceDefaultsSupported,
      update: updateFocused
    }
  }

  if (target.kind === 'local') {
    return {
      defaults: localVisibilityDefaults(
        settings,
        defaultsByHost[LOCAL_EXECUTION_HOST_ID]
      ),
      defaultsSupported: true,
      sourceDefaultsSupported: true,
      update: async (updates) => {
        if (!updates.worktreeVisibilityDefaults) {
          await updateFocused(updates)
          return
        }
        await saveLocalVisibility(updates.worktreeVisibilityDefaults)
      }
    }
  }

  const snapshot = loaded?.environmentId === target.environmentId ? loaded : null
  const defaultsSupported = Boolean(snapshot?.defaults)
  return {
    defaults: snapshot?.defaults ?? undefined,
    defaultsSupported,
    sourceDefaultsSupported: Boolean(snapshot?.sourceDefaultsSupported),
    update: async (updates) => {
      if (!updates.worktreeVisibilityDefaults || !snapshot?.defaults) {
        throw new Error('Update this server to configure visibility defaults.')
      }
      await saveRemoteVisibility(
        target.environmentId,
        updates.worktreeVisibilityDefaults,
        Boolean(snapshot.sourceDefaultsSupported)
      )
    }
  }
}
