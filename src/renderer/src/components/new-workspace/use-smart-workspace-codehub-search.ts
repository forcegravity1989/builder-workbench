import { useEffect } from 'react'
import { createTaskPageCodeHubApi } from '@/lib/codehub-api'
import type { CodeHubApi } from '../../../../shared/codehub-api'
import type { CodeHubTaskItem } from '../../../../shared/codehub-tasks'
import { RESULT_LIMIT } from './name-field/smart-workspace-name-field-model'
import type { TaskSourceContext } from '../../../../shared/work-items/task-source-context'
import { parseTaskItemLink } from '../../../../shared/task-item-link'

type CodeHubSearchInput = {
  debouncedQuery: string
  disabled?: boolean
  repoBackedSearchTargets: readonly {
    repo: { id: string; path: string }
    codehubSourceContext: TaskSourceContext | null
  }[]
  setCodehubItems: (items: CodeHubTaskItem[]) => void
  setCodehubHasMore: (hasMore: boolean) => void
  setCodehubError: (error: string | null) => void
  setCodehubLoading: (loading: boolean) => void
  codehubRefreshNonce: number
}

async function verifyCodeHubIssueResultLinks(
  api: CodeHubApi,
  repo: { repoPath: string; repoId: string },
  remote: { host?: string | null; project?: string | null } | undefined,
  items: readonly Pick<CodeHubTaskItem, 'iid' | 'url'>[]
): Promise<void> {
  const host = remote?.host?.toLowerCase()
  const project = remote?.project?.toLowerCase()
  const alternateHosts = new Map<string, Pick<CodeHubTaskItem, 'iid' | 'url'>>()
  for (const item of items) {
    const link = parseTaskItemLink(item.url)
    if (
      !host ||
      !project ||
      link?.provider !== 'codehub' ||
      link.kind !== 'issue' ||
      link.number !== item.iid ||
      link.repository.toLowerCase() !== project
    ) {
      throw new Error('CodeHub 返回的议题链接与登记仓库不一致')
    }
    if (link.host !== host && !alternateHosts.has(link.host)) {
      alternateHosts.set(link.host, item)
    }
  }
  await Promise.all(
    Array.from(alternateHosts.values(), (item) =>
      api.viewTask({ ...repo, kind: 'issue', iid: item.iid, expectedUrl: item.url })
    )
  )
}

// Why: the composer only links CodeHub issues (no MR/PR tab). Search reuses the
// existing codehub listTasks RPC and its owner/local host routing.
export function useSmartWorkspaceCodeHubSearch({
  foundation,
  exactIssueLookup,
  sourceQueryWithinLimit,
  shouldQueryCodehub
}: {
  foundation: CodeHubSearchInput
  exactIssueLookup: boolean
  sourceQueryWithinLimit: boolean
  shouldQueryCodehub: boolean
}): void {
  const {
    debouncedQuery,
    disabled,
    repoBackedSearchTargets,
    setCodehubItems,
    setCodehubHasMore,
    setCodehubError,
    setCodehubLoading,
    codehubRefreshNonce
  } = foundation

  useEffect(() => {
    // Why: always drop prior results/hasMore/error first so switching repo or
    // query never leaves stale, clickable rows from another project.
    setCodehubItems([])
    setCodehubHasMore(false)
    setCodehubError(null)
    if (!shouldQueryCodehub || disabled) {
      setCodehubLoading(false)
      return
    }
    const targets = repoBackedSearchTargets.filter((target) => target.codehubSourceContext !== null)
    const query = sourceQueryWithinLimit ? debouncedQuery.trim() : ''
    // Why: empty query keeps the design empty-state hint; it must not list the
    // first page of issues (search:undefined would return everything).
    const link = exactIssueLookup && /^https?:\/\//i.test(query) ? parseTaskItemLink(query) : null
    const issueLink = link?.provider === 'codehub' && link.kind === 'issue' ? link : null
    if (
      targets.length === 0 ||
      query === '' ||
      (exactIssueLookup && /^https?:\/\//i.test(query) && !issueLink)
    ) {
      setCodehubLoading(false)
      return
    }
    const number =
      issueLink?.number ??
      (exactIssueLookup && /^#?\d+$/.test(query) ? Number(query.replace(/^#/, '')) : 0)
    let stale = false
    setCodehubLoading(true)
    void Promise.allSettled(
      targets.map(async (target) => {
        const api = createTaskPageCodeHubApi(target.codehubSourceContext)
        const repo = {
          repoPath: target.repo.path,
          repoId: target.repo.id
        }
        if (Number.isSafeInteger(number) && number > 0) {
          const issue = await api.viewTask({
            ...repo,
            kind: 'issue',
            iid: number,
            expectedUrl: issueLink ? query : undefined
          })
          if (issue.iid !== number || !issue.url) {
            throw new Error('CodeHub 未返回与该编号匹配的议题链接')
          }
          const identity = target.codehubSourceContext?.providerIdentity
          const remote = identity?.provider === 'codehub' ? identity : undefined
          if (!issueLink) {
            await verifyCodeHubIssueResultLinks(api, repo, remote, [
              { iid: number, url: issue.url }
            ])
          }
          const item: CodeHubTaskItem = {
            ...repo,
            type: 'issue',
            iid: issue.iid,
            title: issue.title,
            url: issue.url,
            state: issue.state === 'closed' ? 'closed' : 'opened',
            author: issue.author,
            assignees: issue.assignees,
            reviewers: issue.reviewers,
            labels: issue.labels,
            sourceBranch: issue.sourceBranch,
            targetBranch: issue.targetBranch,
            updatedAt: '',
            host: remote?.host ?? undefined,
            project: remote?.project ?? undefined
          }
          return { hasMore: false, items: [item] }
        }
        const listed = await api.listTasks({
          ...repo,
          kind: 'issue',
          state: exactIssueLookup ? 'all' : 'opened',
          limit: RESULT_LIMIT,
          search: query
        })
        if (exactIssueLookup) {
          await verifyCodeHubIssueResultLinks(api, repo, listed.remote, listed.items)
        }
        return {
          hasMore: listed.hasMore,
          items: listed.items.map<CodeHubTaskItem>((item) => ({
            ...item,
            repoId: target.repo.id,
            repoPath: target.repo.path,
            host: listed.remote.host,
            project: listed.remote.project
          }))
        }
      })
    )
      .then((results) => {
        if (stale) {
          return
        }
        const items: CodeHubTaskItem[] = []
        const errors: string[] = []
        let hasMore = false
        for (const result of results) {
          if (result.status === 'fulfilled') {
            items.push(...result.value.items)
            hasMore ||= result.value.hasMore
          } else {
            errors.push(
              result.reason instanceof Error ? result.reason.message : String(result.reason)
            )
          }
        }
        setCodehubItems(items.slice(0, RESULT_LIMIT))
        setCodehubHasMore(hasMore || items.length > RESULT_LIMIT)
        // Why: login/permission/CLI failures must surface, not masquerade as "no results".
        setCodehubError(errors[0] ?? null)
      })
      .catch((error: unknown) => {
        if (!stale) {
          setCodehubItems([])
          setCodehubError(error instanceof Error ? error.message : String(error))
        }
      })
      .finally(() => {
        if (!stale) {
          setCodehubLoading(false)
        }
      })
    return () => {
      stale = true
    }
  }, [
    codehubRefreshNonce,
    debouncedQuery,
    disabled,
    exactIssueLookup,
    repoBackedSearchTargets,
    setCodehubError,
    setCodehubHasMore,
    setCodehubItems,
    setCodehubLoading,
    shouldQueryCodehub,
    sourceQueryWithinLimit
  ])
}
