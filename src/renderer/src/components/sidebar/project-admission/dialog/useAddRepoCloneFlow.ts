import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import type { RepoCloneProgress } from '../../../../../../shared/git/clone/clone-target-check'
import { toast } from 'sonner'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { AddRepoExistingWorkspaceSource } from '../../../../../../shared/telemetry/schemas/telemetry-property-schemas'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { getCloneDestinationAutoFill } from '../create/clone-defaults'
import type { AddRepoDialogStep } from './add-repo-dialog-types'
import { translate } from '@/i18n/i18n'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { upsertAddedRepoWithProjectHostSetup } from '../completion/add-repo-store-upsert'
import {
  resolveAddRepoRuntimeTarget,
  worktreeRefreshOptions
} from '../host-selection/add-repo-runtime-owner'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  useCloneFolderOverride,
  type CloneFolderOverride
} from '../clone-folder/use-clone-folder-override'

export function useAddRepoCloneFlow({
  step,
  cloneEntry,
  hostId,
  activeRuntimeEnvironmentId,
  workspaceDir,
  fetchWorktrees,
  onGitRepoReady
}: {
  step: AddRepoDialogStep
  cloneEntry?: { id: number; url?: string }
  /** The dialog's chosen host; null while it is unresolved, which blocks the clone. */
  hostId?: string | null
  activeRuntimeEnvironmentId: string | null | undefined
  workspaceDir: string | null | undefined
  fetchWorktrees: (
    repoId: string,
    options?: {
      requireAuthoritative?: boolean
      executionHostId?: ExecutionHostId
    }
  ) => Promise<unknown>
  onGitRepoReady: (
    repoId: string,
    source: AddRepoExistingWorkspaceSource,
    executionHostId?: ExecutionHostId
  ) => Promise<void>
}): {
  cloneUrl: string
  cloneDestination: string
  cloneError: string | null
  cloneFolder: CloneFolderOverride | null
  cloneProgress: RepoCloneProgress | null
  isCloning: boolean
  changeCloneUrl: (url: string) => void
  changeCloneDestination: (destination: string) => void
  changeCloneFolderName: (name: string) => void
  setCloneError: Dispatch<SetStateAction<string | null>>
  resetCloneFlow: () => void
  handlePickDestination: () => Promise<void>
  handleClone: () => Promise<void>
} {
  const entryId = cloneEntry?.id
  const [cloneUrlEdit, setCloneUrlEdit] = useState<{ entryId?: number; url: string } | null>(null)
  const cloneUrl =
    cloneUrlEdit && cloneUrlEdit.entryId === entryId ? cloneUrlEdit.url : (cloneEntry?.url ?? '')
  const workbench = isWorkbenchShell()
  const destinationScope = workbench
    ? JSON.stringify([entryId, hostId, activeRuntimeEnvironmentId])
    : ''
  const [previousScope, setPreviousScope] = useState(destinationScope)
  // null is untouched. An empty string is a deliberate edit, even before the IPC reply.
  const [destination, setCloneDestination] = useState<string | null>(null)
  if (previousScope !== destinationScope) {
    setPreviousScope(destinationScope)
    setCloneDestination(null)
  }
  const cloneDestination = destination ?? ''
  const [isCloning, setIsCloning] = useState(false)
  const [cloneError, setCloneError] = useState<string | null>(null)
  const { cloneFolder, cloneArgs, setCloneFolderName, resetCloneFolder, checkCloneFolderTaken } =
    useCloneFolderOverride(cloneUrl, cloneDestination)
  const [cloneProgress, setCloneProgress] = useState<RepoCloneProgress | null>(null)
  const hostToken = activeRuntimeEnvironmentId?.trim() ?? ''
  const hostTokenRef = useRef(hostToken)
  hostTokenRef.current = hostToken
  // Reject stale callbacks after a clone flow is reset or superseded.
  const cloneGenRef = useRef(0)
  // Allow late settings hydration to fill the default once per clone-step entry.
  const [cloneStepAutoFilled, setCloneStepAutoFilled] = useState(false)

  const cloneDestinationAutoFill =
    !workbench &&
    getCloneDestinationAutoFill({
      step,
      cloneDestination,
      activeRuntimeEnvironmentId,
      workspaceDir,
      cloneStepAutoFilled
    })
  if (step !== 'clone') {
    if (cloneStepAutoFilled) {
      setCloneStepAutoFilled(false)
    }
  } else if (cloneDestinationAutoFill) {
    // Late defaults may seed local destinations; remote clone paths remain user-entered.
    setCloneStepAutoFilled(true)
    setCloneDestination(cloneDestinationAutoFill.destination)
  }

  const needsLocalParent =
    workbench &&
    step === 'clone' &&
    hostId === LOCAL_EXECUTION_HOST_ID &&
    !hostToken &&
    destination === null
  useEffect(() => {
    if (!needsLocalParent) {
      return
    }
    let cancelled = false
    void window.api.repos
      .getDefaultCreateProjectParent()
      .then((parent) => {
        if (!cancelled && parent) {
          setCloneDestination((current) => current ?? parent)
        }
      })
      .catch(() => {
        // A missing suggestion must not block manual entry.
      })
    return () => {
      cancelled = true
    }
  }, [destinationScope, needsLocalParent])

  const resetCloneFlow = useCallback((): void => {
    cloneGenRef.current++
    setCloneUrlEdit(null)
    setCloneDestination(null)
    setIsCloning(false)
    setCloneError(null)
    resetCloneFolder()
    setCloneProgress(null)
  }, [resetCloneFolder])

  // Each edit clears the last clone failure, which no longer describes these inputs.
  const changeCloneUrl = useCallback(
    (url: string): void => {
      setCloneUrlEdit({ entryId, url })
      setCloneError(null)
    },
    [entryId]
  )
  const changeCloneDestination = useCallback((destination: string): void => {
    setCloneDestination(destination)
    setCloneError(null)
  }, [])
  const changeCloneFolderName = useCallback(
    (name: string): void => {
      setCloneFolderName(name)
      setCloneError(null)
    },
    [setCloneFolderName]
  )

  const handlePickDestination = useCallback(async (): Promise<void> => {
    if (activeRuntimeEnvironmentId?.trim()) {
      // Native folder pickers return client-local paths; remote clone destinations must name paths on their host.
      toast.error(
        translate(
          'auto.components.sidebar.useAddRepoCloneFlow.0dc4d1b657',
          'Enter a host path for the clone destination.'
        )
      )
      return
    }
    const gen = cloneGenRef.current
    const dir = await window.api.repos.pickDirectory()
    if (dir && gen === cloneGenRef.current) {
      setCloneDestination(dir)
      setCloneError(null)
    }
  }, [activeRuntimeEnvironmentId])

  const handleClone = useCallback(async (): Promise<void> => {
    // Why: without a resolved host the clone below would land on this computer.
    if (!cloneArgs.url || !cloneArgs.destination || hostId === null) {
      return
    }
    const requestHostToken = hostTokenRef.current
    const gen = ++cloneGenRef.current
    const isCurrent = (): boolean =>
      gen === cloneGenRef.current && requestHostToken === hostTokenRef.current
    setIsCloning(true)
    setCloneError(null)
    setCloneProgress(null)
    try {
      const target = resolveAddRepoRuntimeTarget(activeRuntimeEnvironmentId)
      if (await checkCloneFolderTaken(target, isCurrent)) {
        return
      }
      let repo: Repo
      if (target.kind === 'environment') {
        // Cloning is the user's act: it may wake an idle-stopped WSL host (#46567).
        repo = (
          await callRuntimeRpc<{ repo: Repo }>(target, 'repo.clone', cloneArgs, {
            timeoutMs: 10 * 60_000,
            wake: true
          })
        ).repo
      } else {
        const progressId = createNonSecureContextUuid()
        const unsubscribe = window.api.repos.onCloneProgress((progress) => {
          if (isCurrent() && progress.progressId === progressId) {
            setCloneProgress(progress)
          }
        })
        try {
          repo = await window.api.repos.clone({ ...cloneArgs, progressId })
          // Reusing an existing checkout skips Git and goes straight to workspace preparation.
          if (isCurrent()) {
            setCloneProgress({ progressId, phase: 'importing', percent: null })
          }
        } finally {
          unsubscribe()
        }
      }
      if (!isCurrent()) {
        return
      }
      const { repo: ownedRepo } = upsertAddedRepoWithProjectHostSetup(repo, {
        runtimeEnvironmentId: activeRuntimeEnvironmentId
      })
      toast.success(
        translate('auto.components.sidebar.useAddRepoCloneFlow.4d0013cc93', 'Repository cloned'),
        { description: ownedRepo.displayName }
      )
      // A persisted repo should still reveal after a transient non-authoritative refresh.
      const ownerOptions = worktreeRefreshOptions(activeRuntimeEnvironmentId)
      await fetchWorktrees(ownedRepo.id, ownerOptions)
      if (!isCurrent()) {
        return
      }
      await onGitRepoReady(ownedRepo.id, 'clone_url', ownerOptions.executionHostId)
    } catch (err) {
      if (!isCurrent()) {
        return
      }
      const message = extractIpcErrorMessage(err, String(err))
      setCloneError(message)
    } finally {
      if (isCurrent()) {
        setIsCloning(false)
      }
    }
  }, [
    activeRuntimeEnvironmentId,
    checkCloneFolderTaken,
    cloneArgs,
    fetchWorktrees,
    hostId,
    onGitRepoReady
  ])

  return {
    cloneUrl,
    cloneDestination,
    cloneError,
    cloneFolder,
    cloneProgress,
    isCloning,
    changeCloneUrl,
    changeCloneDestination,
    changeCloneFolderName,
    setCloneError,
    resetCloneFlow,
    handlePickDestination,
    handleClone
  }
}
