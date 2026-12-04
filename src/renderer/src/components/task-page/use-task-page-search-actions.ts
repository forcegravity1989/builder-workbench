import type { TaskPageGitHubQuietRefreshModel } from './github/refresh/use-task-page-github-quiet-refresh'
import React, { useCallback, useEffect } from 'react'
import type { PRFilterChange } from '@/components/github/PRFilterSections'
import {
  scopeGitHubTaskSearch,
  getDefaultPresetForGitHubTaskKind
} from '../../../../shared/work-items/task-github-search'
import { matchGitHubPRPreset, patchGitHubTaskQuery } from './github/listing/task-page-pr-chips'
import type { TaskViewPresetId } from '../../../../shared/ui-chrome/ui-chrome-types'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { GitHubTaskKind } from '@/components/task-page/task-page-localized-options'
import { parseTaskQuery, serializeTaskQuery } from '../../../../shared/work-items/task-query'
import { seedWorkbenchTaskQuery } from '../../../../shared/workbench/task-scope'
import { getTaskPresetQuery } from '../../../../shared/work-items/task-preset-query'
import { shouldSuppressEnterSubmit } from '@/lib/workspace/creation/new-workspace-enter-guard'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'

export function useTaskPageSearchActions(model: TaskPageGitHubQuietRefreshModel) {
  const {
    setTaskResumeState,
    activeModal,
    taskSource,
    githubMode,
    taskSearchInputRef,
    dialogWorkItem,
    newIssueOpen,
    newLinearProjectOpen,
    newLinearIssueOpen,
    newJiraIssueOpen,
    updateSettings,
    taskSearchInput,
    appliedTaskSearch,
    filteredDraftResumeRef,
    setTaskSearchInput,
    setAppliedTaskSearch,
    setActiveTaskPreset,
    setTasksFiltering,
    setTaskRefreshNonce,
    activeGithubTaskKind,
    workbenchScope
  } = model
  const applyPRFilterChange = useCallback(
    (change: PRFilterChange): void => {
      const queryInput = workbenchScope ? taskSearchInput : appliedTaskSearch
      const applied =
        workbenchScope?.goalId && !queryInput.trim()
          ? ''
          : scopeGitHubTaskSearch(queryInput, activeGithubTaskKind)
      const next = patchGitHubTaskQuery(applied, change)
      // Why: a query equal to a saved PR preset is applied as that preset, or restore, prefetch keys and the phone see an unknown string.
      const preset = activeGithubTaskKind === 'prs' ? matchGitHubPRPreset(next) : null
      const query = preset ? getTaskPresetQuery(preset) : next
      // Carry the filter change into a pending draft so its idle submit keeps the filter and the edits.
      const draft =
        !workbenchScope && taskSearchInput.trim()
          ? scopeGitHubTaskSearch(taskSearchInput, activeGithubTaskKind)
          : applied
      const patchedDraft = draft === applied ? query : patchGitHubTaskQuery(draft, change)
      const draftPreset =
        activeGithubTaskKind !== 'prs' || patchedDraft === query
          ? preset
          : matchGitHubPRPreset(patchedDraft)
      const draftQuery = draftPreset ? getTaskPresetQuery(draftPreset) : patchedDraft
      // A filter click used to commit the draft immediately, so resume that click if we leave before idle.
      filteredDraftResumeRef.current =
        draftQuery === query
          ? null
          : { appliedQuery: query, githubItemsPreset: draftPreset, githubItemsQuery: draftQuery }
      setTaskSearchInput(draftQuery)
      setAppliedTaskSearch(query)
      setActiveTaskPreset(preset)
      if (!workbenchScope) {
        setTaskResumeState({ githubItemsPreset: preset, githubItemsQuery: query })
      }
      // Why: a filter change replaces every row's meaning; show the load skeleton so stale rows don't read as if the filter did nothing.
      if (!workbenchScope?.goalId) {
        setTasksFiltering(true)
        setTaskRefreshNonce((current) => current + 1)
      }
    },
    [
      activeGithubTaskKind,
      workbenchScope,
      appliedTaskSearch,
      filteredDraftResumeRef,
      setTaskResumeState,
      taskSearchInput,
      setActiveTaskPreset,
      setTasksFiltering,
      setTaskSearchInput,
      setTaskRefreshNonce,
      setAppliedTaskSearch
    ]
  )
  const handleApplyTaskSearch = useCallback((): void => {
    const scoped =
      workbenchScope?.goalId && !taskSearchInput.trim()
        ? ''
        : scopeGitHubTaskSearch(taskSearchInput, activeGithubTaskKind)
    filteredDraftResumeRef.current = null
    setTaskSearchInput(scoped)
    setAppliedTaskSearch(scoped)
    setActiveTaskPreset(null)
    if (!workbenchScope) {
      setTaskResumeState({ githubItemsPreset: null, githubItemsQuery: scoped })
    }
    if (!workbenchScope?.goalId) {
      setTasksFiltering(true)
      setTaskRefreshNonce((current) => current + 1)
    }
  }, [
    activeGithubTaskKind,
    workbenchScope,
    filteredDraftResumeRef,
    setTaskResumeState,
    taskSearchInput,
    setTasksFiltering,
    setTaskSearchInput,
    setTaskRefreshNonce,
    setAppliedTaskSearch,
    setActiveTaskPreset
  ])
  const handleTaskSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      const next = event.target.value
      setTaskSearchInput(next)
      setActiveTaskPreset(null)
    },
    [setTaskSearchInput, setActiveTaskPreset]
  )
  const handleSetDefaultTaskPreset = useCallback(
    (presetId: TaskViewPresetId): void => {
      void updateSettings({
        defaultTaskViewPreset: presetId
      }).catch(() => {
        toast.error(
          translate('auto.components.TaskPage.fe380f306c', 'Failed to save default task view.')
        )
      })
    },
    [updateSettings]
  )
  const handleSelectGithubTaskKind = useCallback(
    (kind: GitHubTaskKind): void => {
      const preset = getDefaultPresetForGitHubTaskKind(kind)
      let query = getTaskPresetQuery(preset)
      if (workbenchScope) {
        const parsed = parseTaskQuery(taskSearchInput)
        parsed.scope = kind === 'prs' ? 'pr' : 'issue'
        if (kind === 'issues') {
          parsed.draft = false
          parsed.reviewRequested = null
          parsed.reviewedBy = null
          if (parsed.state === 'merged') {
            parsed.state = 'open'
          }
        }
        query = seedWorkbenchTaskQuery(serializeTaskQuery(parsed), workbenchScope)
      }
      filteredDraftResumeRef.current = null
      setTaskSearchInput(query)
      setAppliedTaskSearch(query)
      setActiveTaskPreset(workbenchScope ? null : preset)
      if (!workbenchScope) {
        setTaskResumeState({ githubItemsPreset: preset, githubItemsQuery: query })
      }
      if (!workbenchScope?.goalId) {
        setTasksFiltering(true)
        setTaskRefreshNonce((current) => current + 1)
      }
    },
    [
      workbenchScope,
      taskSearchInput,
      filteredDraftResumeRef,
      setTaskResumeState,
      setActiveTaskPreset,
      setTasksFiltering,
      setTaskSearchInput,
      setTaskRefreshNonce,
      setAppliedTaskSearch
    ]
  )
  const handleResetGithubTaskSearch = useCallback((): void => {
    if (!workbenchScope) {
      handleSelectGithubTaskKind(activeGithubTaskKind)
      return
    }
    const goalIssues = workbenchScope.goalId && activeGithubTaskKind === 'issues'
    const preset = getDefaultPresetForGitHubTaskKind(activeGithubTaskKind)
    const query = goalIssues
      ? ''
      : seedWorkbenchTaskQuery(getTaskPresetQuery(preset), workbenchScope)
    setTaskSearchInput(query)
    setAppliedTaskSearch(query)
    setActiveTaskPreset(goalIssues ? null : preset)
  }, [
    activeGithubTaskKind,
    handleSelectGithubTaskKind,
    setActiveTaskPreset,
    setAppliedTaskSearch,
    setTaskSearchInput,
    workbenchScope
  ])
  const handleTaskSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>): void => {
      if (event.key === 'Enter') {
        // React SyntheticEvent does not expose isComposing; use nativeEvent.
        if (
          shouldSuppressEnterSubmit(
            {
              isComposing: event.nativeEvent.isComposing,
              shiftKey: event.shiftKey
            },
            false
          )
        ) {
          return
        }
        event.preventDefault()
        handleApplyTaskSearch()
      }
    },
    [handleApplyTaskSearch]
  )
  useEffect(() => {
    if (
      !isWorkbenchShell() ||
      taskSource !== 'github' ||
      githubMode !== 'items' ||
      dialogWorkItem ||
      newIssueOpen ||
      newLinearProjectOpen ||
      newLinearIssueOpen ||
      newJiraIssueOpen ||
      activeModal !== 'none'
    ) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const isMac = navigator.userAgent.includes('Mac')
      const modifierPressed = isMac ? event.metaKey : event.ctrlKey
      if (!modifierPressed || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') {
        return
      }
      const input = taskSearchInputRef.current
      if (!input) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target !== input &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      input.focus()
      input.select()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [
    activeModal,
    dialogWorkItem,
    githubMode,
    newIssueOpen,
    newLinearProjectOpen,
    newLinearIssueOpen,
    newJiraIssueOpen,
    taskSource,
    taskSearchInputRef
  ])
  return {
    ...model,
    applyPRFilterChange,
    handleApplyTaskSearch,
    handleTaskSearchChange,
    handleSetDefaultTaskPreset,
    handleSelectGithubTaskKind,
    handleResetGithubTaskSearch,
    handleTaskSearchKeyDown
  }
}
export type TaskPageSearchActionsModel = ReturnType<typeof useTaskPageSearchActions>
