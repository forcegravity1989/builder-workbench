import { useState } from 'react'
import { translate } from '@/i18n/i18n'
import { useTaskPageCodeHubLoading, type CodeHubTaskRow } from '../../use-task-page-codehub-loading'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'
import { useCodeHubDetailItem } from './use-codehub-detail-item'
import { codeHubItemAction } from './CodeHubTaskPage'
import { renderCodeHubRow } from './ItemList'

export function useMixedCodeHub(model: TaskPageComposerActionsModel) {
  const {
    codehubRepos,
    appliedTaskQuery: query,
    activeGithubTaskKind,
    taskRefreshNonce,
    pageData
  } = model
  const [items, setCodehubItems] = useState<CodeHubTaskRow[]>([])
  const [loading, setCodehubLoading] = useState(false)
  const [error, setCodehubError] = useState<string | null>(null)
  const [revision, setCodehubRefreshNonce] = useState(0)
  const authors = query.authors.map((name) => name.toLowerCase())
  const reviewer = query.reviewRequested?.toLowerCase()
  const mr = activeGithubTaskKind === 'prs'
  const enabled =
    codehubRepos.length > 0 && !pageData.workbenchTaskScope && model.taskSource === 'github'
  const mine = mr ? query.authors.includes('@me') : query.assignee === '@me'
  // The CLI list lacks draft and completed review metadata. Never present
  // unfiltered rows as matches or resolve GitHub's login as a CodeHub user.
  const unsupported =
    query.draft ||
    query.reviewedBy ||
    (!mr && authors.includes('@me')) ||
    (mr && ((mine && (authors.length > 1 || reviewer === '@me')) || query.assignee === '@me'))
  const { codehubHasMore } = useTaskPageCodeHubLoading({
    selectedRepos: codehubRepos,
    taskSource: enabled && !unsupported ? 'codehub' : '',
    codehubView: mr ? 'mrs' : 'issues',
    codehubState: query.state === 'open' ? 'opened' : (query.state ?? 'all'),
    codehubPreset: mine ? 'mine' : query.reviewRequested === '@me' ? 'review' : 'open',
    codehubQuery: query.freeText,
    codehubAuthor: !mine && authors.length === 1 ? query.authors[0] : '',
    codehubAssignee: query.assignee ?? '',
    codehubLabels: query.labels,
    codehubRefreshNonce: revision + taskRefreshNonce,
    setCodehubItems,
    setCodehubLoading,
    setCodehubError,
    pageData
  })
  const { setCodehubDetailItem } = useCodeHubDetailItem({ ...model, selectedRepos: codehubRepos })
  const rowModel = {
    ...model,
    selectedRepos: codehubRepos,
    setCodehubDetailItem,
    setCodehubRefreshNonce,
    handleUseCodeHubItem: codeHubItemAction(model)
  }
  // CodeHub returns a bounded list without a page cursor. Keep it on page one
  // so paging the GitHub result never duplicates or re-requests CodeHub rows.
  const rows =
    enabled && !unsupported && model.currentPage === 0
      ? items.filter((item) => {
          if (item.type !== (mr ? 'mr' : 'issue')) {
            return false
          }
          if (
            mr &&
            reviewer &&
            reviewer !== '@me' &&
            !item.reviewers.some((name) => name.toLowerCase() === reviewer)
          ) {
            return false
          }
          if (
            authors.length &&
            !(mr && mine) &&
            !authors.includes(item.author?.toLowerCase() ?? '')
          ) {
            return false
          }
          if (!mr) {
            if (
              mine &&
              query.freeText &&
              ![item.title, item.iid, item.author, ...item.labels]
                .join(' ')
                .toLowerCase()
                .includes(query.freeText.toLowerCase())
            ) {
              return false
            }
            if (
              !mine &&
              query.assignee &&
              !item.assignees.some((name) => name.toLowerCase() === query.assignee?.toLowerCase())
            ) {
              return false
            }
            if (
              !query.labels.every((label) =>
                item.labels.some((value) => value.toLowerCase() === label.toLowerCase())
              )
            ) {
              return false
            }
          }
          return true
        })
      : []
  return {
    enabled,
    rows,
    error: enabled
      ? unsupported
        ? translate(
            'auto.components.TaskPage.codehubUnsupportedFilters',
            'CodeHub results are hidden because this combination of filters is unsupported. Remove filters to see results.'
          )
        : error
      : null,
    loading: enabled && !unsupported && loading,
    hasMore: enabled && !unsupported && codehubHasMore,
    render: (item: CodeHubTaskRow) => renderCodeHubRow(rowModel, item)
  }
}
