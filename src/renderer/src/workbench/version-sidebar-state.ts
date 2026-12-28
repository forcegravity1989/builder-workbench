import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'

export type VersionSidebarProjection = {
  worktreeIdentities: ReadonlySet<string>
}

/** One "reveal this version-bound tree in the version tree" request (#762). */
export type VersionTreeWorktreeRevealRequest = {
  rowKey: string
  version: string
  worktreeIdentity: string
  highlight: boolean
  sequence: number
}

const listeners = new Set<() => void>()
let projection: VersionSidebarProjection = {
  worktreeIdentities: new Set()
}
let focusSequence = 0
let focusRequest: { rowKey: string; sequence: number } | null = null
type NavigationReveal = {
  rowKey: string
  version: string | undefined
  guide: boolean
  sequence: number
}
let navigationReveal: NavigationReveal | null = null
let endNavigationReveal: (() => void) | undefined

export function revealNavigationVersion(
  rowKey: string,
  version: string | undefined,
  guide: boolean
): void {
  endNavigationReveal?.()
  navigationReveal = { rowKey, version, guide, sequence: ++focusSequence }
  let started = false
  const end = () => {
    unsubscribe()
    window.clearTimeout(timer)
    navigationReveal = null
    endNavigationReveal = undefined
    emit()
  }
  const timer = guide
    ? window.setTimeout(() => {
        if (!started) {
          end()
        }
      }, 8500)
    : undefined
  const unsubscribe = useAppStore.subscribe((next, previous) => {
    if (
      next.activeView !== previous.activeView ||
      next.activeWorktreeId !== previous.activeWorktreeId ||
      next.activeWorkspaceExecutionHostId !== previous.activeWorkspaceExecutionHostId ||
      (started && next.activeContextualTourId !== 'workbench-versions')
    ) {
      end()
    } else if (
      guide &&
      next.activeContextualTourId === 'workbench-versions' &&
      previous.activeContextualTourId !== next.activeContextualTourId
    ) {
      started = true
    }
  })
  endNavigationReveal = end
  emit()
}

export function clearNavigationVersion(): void {
  endNavigationReveal?.()
}

export function useNavigationVersion(rowKey?: string): NavigationReveal | null {
  const reveal = useSyncExternalStore(
    subscribeVersionSidebar,
    () => navigationReveal,
    () => null
  )
  return rowKey === undefined || reveal?.rowKey === rowKey ? reveal : null
}
let treeRevealSequence = 0
let treeRevealRequest: VersionTreeWorktreeRevealRequest | null = null

export function subscribeVersionSidebar(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

const projectProjections = new Map<string, ReadonlySet<string>>()
let owners = new Map<string, string>()

export function getVersionTreeOwner(identity: string): string | undefined {
  return owners.get(identity)
}

export function publishVersionSidebarProjection(
  rowKey: string,
  identities: ReadonlySet<string> | null
): void {
  const previous = projectProjections.get(rowKey)
  if (identities?.size) {
    if (previous?.size === identities.size && [...identities].every((id) => previous.has(id))) {
      return
    }
    projectProjections.set(rowKey, identities)
  } else if (!projectProjections.delete(rowKey)) {
    return
  }
  owners = new Map()
  for (const [key, trees] of projectProjections) {
    for (const id of trees) {
      owners.set(id, key)
    }
  }
  projection = { worktreeIdentities: new Set(owners.keys()) }
  emit()
}

export function requestVersionSidebarFocus(rowKey: string): void {
  clearNavigationVersion()
  focusRequest = { rowKey, sequence: ++focusSequence }
  emit()
}

export function consumeVersionSidebarFocus(sequence: number): void {
  if (focusRequest?.sequence === sequence) {
    focusRequest = null
    emit()
  }
}

export function requestVersionTreeWorktreeReveal(
  request: Omit<VersionTreeWorktreeRevealRequest, 'sequence'>
): void {
  treeRevealRequest = { ...request, sequence: ++treeRevealSequence }
  emit()
}

/** Single consumer clears on success or retry exhaustion; stale sequences are ignored. */
export function consumeVersionTreeWorktreeReveal(sequence: number): void {
  if (treeRevealRequest?.sequence === sequence) {
    treeRevealRequest = null
    emit()
  }
}

/** Non-React sidebar-order consumers read the latest projection on each keystroke. */
export function getVersionSidebarProjection(): VersionSidebarProjection {
  return projection
}

export function useVersionSidebarProjection(): VersionSidebarProjection {
  return useSyncExternalStore(
    subscribeVersionSidebar,
    () => projection,
    () => projection
  )
}

export function useVersionSidebarFocusRequest(): typeof focusRequest {
  return useSyncExternalStore(
    subscribeVersionSidebar,
    () => focusRequest,
    () => focusRequest
  )
}

export function readExpandedVersionStore(key: string | null): Set<string> | null {
  if (!key) {
    return null
  }
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? new Set(parsed.filter((value): value is string => typeof value === 'string'))
      : null
  } catch {
    return null
  }
}

export function useVersionTreeWorktreeRevealRequest(): VersionTreeWorktreeRevealRequest | null {
  return useSyncExternalStore(
    subscribeVersionSidebar,
    () => treeRevealRequest,
    () => treeRevealRequest
  )
}
