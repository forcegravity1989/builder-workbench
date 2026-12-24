import type { GhAccountBinding } from '../../../shared/github/accounts/account-binding'
import {
  withGitHubRepoExecution,
  type LocalGitExecOptions
} from '../repositories/github-repository-identity'
import { normalizePRCheckHeadSha } from '../../../shared/github/checks/pr-check-head'

import type { GitHubWorkItemDetails } from '../../../shared/github/work-items/work-item-types'
import type { IssueSourcePreference } from '../../../shared/repository/repo-types'
import { getPRChecksObservation } from '../client/check/get-pr-checks'
import type { PRChecksObservation } from '../client/check/pr-checks-last-outcome'
import { ownerRepoFromPullRequestUrl } from '../client/github-exec-scope'
import { getPRComments } from '../client/fetch/get-pr-comments'
import {
  getWorkItemWithRepository,
  getWorkItemWithExactRepository
} from '../client/fetch/get-work-item'
import { fetchPullRequestWorkItem } from '../client/fetch/work-item-fetch'
import { classifyGhError } from '../api/gh-error-classification'
import { extractExecError } from '../../git/command-runner/process-capture/exec-error'
import { acquire, release } from '../execution/github-operation-slots'

import { resolveGitHubRepoExecution } from '../repositories/github-api-repository'
import { resolveGitHubWorkItemLinkRepository } from '../repositories/github-work-item-link-repository'
import type { GitHubRepositoryIdentity as GitHubApiRepository } from '../../../shared/github/repositories/repository-identity'
import { isValidGitHubApiRepository } from '../repositories/github-api-repository-validation'
import {
  getIssueBodyAndComments,
  getIssueDetailsViaGraphQL
} from '../issues/issue-work-item-details'
import {
  getPRFiles,
  getPRMetadata,
  mergePRFileViewedStates
} from '../pull-requests/files/pull-request-file-data'
import { getPRDetailContext } from '../pull-requests/files/pull-request-detail-context'

import {
  enrichItemDisplayAvatars,
  getMentionParticipants,
  getWorkItemParticipants
} from './work-item-participants'

function localGitOptionArgs(options: LocalGitExecOptions = {}): [] | [LocalGitExecOptions] {
  return Object.keys(options).length > 0 ? [options] : []
}

async function withWorkItemDetailsPermit<T>(operation: () => Promise<T>): Promise<T> {
  await acquire()
  try {
    return await operation()
  } finally {
    release()
  }
}

async function getPRChecksForDetails(
  repoPath: string,
  prNumber: number,
  headSha: string | undefined,
  repository: GitHubApiRepository | null,
  canonical: boolean,
  connectionId?: string | null,
  localGitOptions: LocalGitExecOptions = {}
): Promise<PRChecksObservation> {
  if (!repository) {
    return { checks: [] }
  }
  try {
    return await getPRChecksObservation(
      repoPath,
      prNumber,
      headSha,
      repository,
      { noCache: true, userRefresh: canonical },
      connectionId,
      ...localGitOptionArgs(localGitOptions)
    )
  } catch (error) {
    console.warn('getWorkItemDetails PR checks failed:', error)
    return { checks: [] }
  }
}

export async function getWorkItemDetails(
  repoPath: string,
  number: number,
  type?: 'issue' | 'pr',
  connectionId?: string | null,
  localGitOptions: LocalGitExecOptions = {},
  preference?: IssueSourcePreference,
  repositoryOverride?: unknown,
  // Only an explicit Refresh asks for uncached reads whose required parts fail instead of collapsing to empty.
  canonical = false,
  expectedGhAccount?: GhAccountBinding | null
): Promise<GitHubWorkItemDetails | null> {
  return withGitHubRepoExecution(
    repoPath,
    connectionId,
    localGitOptions,
    async () => {
      let repositoryTarget: GitHubApiRepository | null = null
      if (type && repositoryOverride != null) {
        if (!isValidGitHubApiRepository(repositoryOverride)) {
          return null
        }
        repositoryTarget = (
          await resolveGitHubRepoExecution(
            repoPath,
            repositoryOverride,
            connectionId,
            localGitOptions
          )
        ).ownerRepo
        if (!repositoryTarget) {
          return null
        }
      }
      if (type === 'pr' && repositoryTarget) {
        const matchedRepository = await resolveGitHubWorkItemLinkRepository(
          repoPath,
          repositoryTarget,
          { allowSameHost: false },
          connectionId,
          localGitOptions
        )
        if (!matchedRepository) {
          return null
        }
        // Launch PR item and all detail reads in one parallel wave since (owner, repo, number) is already verified.
        const itemRead = withWorkItemDetailsPermit(() =>
          fetchPullRequestWorkItem(
            repoPath,
            matchedRepository,
            number,
            connectionId,
            localGitOptions,
            { includeChecksSummary: false }
          )
        ).catch((err: unknown) => {
          const stderr = extractExecError(err).stderr || (err instanceof Error ? err.message : '')
          console.warn(`getWorkItemDetails pr lookup failed: ${classifyGhError(stderr).type}`)
          return null
        })
        const detailContext = withWorkItemDetailsPermit(() =>
          getPRDetailContext(repoPath, number, matchedRepository, connectionId, localGitOptions)
        )
        const filesRead = withWorkItemDetailsPermit(() =>
          getPRFiles(repoPath, number, matchedRepository, connectionId, localGitOptions, {
            noCache: canonical
          })
        )
        const commentsRead = getPRComments(
          repoPath,
          number,
          { prRepo: matchedRepository, noCache: canonical },
          connectionId,
          ...localGitOptionArgs(localGitOptions)
        )
        const checksRead = getPRChecksForDetails(
          repoPath,
          number,
          undefined,
          matchedRepository,
          canonical,
          connectionId,
          localGitOptions
        )
        // Prevent unhandled rejections if itemRead settles to null and we return early.
        void detailContext.catch(() => undefined)
        void filesRead.catch(() => undefined)
        void commentsRead.catch(() => undefined)
        void checksRead.catch(() => undefined)

        const item = await itemRead
        if (!item) {
          return null
        }
        const metadataRead = detailContext.then(
          ({ metadata }) =>
            metadata ??
            withWorkItemDetailsPermit(() =>
              getPRMetadata(repoPath, item.number, matchedRepository, connectionId, localGitOptions)
            )
        )
        const detailReads = Promise.all([detailContext, metadataRead, filesRead, commentsRead])
        const participantsRead = detailReads.then(([{ participants }, , , comments]) =>
          withWorkItemDetailsPermit(() =>
            getMentionParticipants(
              repoPath,
              item,
              comments,
              participants,
              matchedRepository,
              connectionId,
              localGitOptions
            )
          )
        )
        const [
          [{ viewedStates }, metadata, files, comments],
          { checks, summary },
          mentionParticipants
        ] = await Promise.all([detailReads, checksRead, participantsRead])
        const headSha = metadata.headSha ?? item.headSha

        return {
          item: enrichItemDisplayAvatars(
            {
              ...item,
              prRepo: matchedRepository,
              checksSummary:
                summary &&
                item.number === number &&
                summary.headSha === normalizePRCheckHeadSha(headSha) &&
                summary.headSha === normalizePRCheckHeadSha(item.headSha)
                  ? summary.value
                  : undefined
            },
            mentionParticipants
          ),
          body: metadata.body,
          bodyImageUrls: metadata.bodyImageUrls,
          comments,
          headSha: metadata.headSha,
          baseSha: metadata.baseSha,
          pullRequestId: viewedStates?.pullRequestId,
          checks,
          files: files === null ? undefined : mergePRFileViewedStates(files, viewedStates),
          filesUnavailable: files === null,
          participants: mentionParticipants
        }
      }
      const {
        item,
        repository: selectedRepository,
        issueDetails
      } = repositoryTarget
        ? await getWorkItemWithExactRepository(
            repoPath,
            repositoryTarget,
            number,
            type === 'pr' ? 'pr' : 'issue',
            connectionId,
            localGitOptions,
            { issueDetails: { fresh: canonical }, includeChecksSummary: false }
          )
        : await getWorkItemWithRepository(
            repoPath,
            number,
            type,
            connectionId,
            localGitOptions,
            preference,
            { includeIssueDetails: type === 'issue' && !canonical, includeChecksSummary: false }
          )
      if (!item) {
        return null
      }

      // The clone selects execution; an addressed item selects every detail read.
      const resolvedRepository =
        item.type === 'issue' || repositoryTarget
          ? selectedRepository
          : (
              await resolveGitHubRepoExecution(
                repoPath,
                item.prRepo ?? ownerRepoFromPullRequestUrl(item.url),
                connectionId,
                localGitOptions
              )
            ).ownerRepo

      if (item.type === 'issue') {
        return withWorkItemDetailsPermit(async () => {
          const collapsed =
            issueDetails === undefined
              ? await getIssueDetailsViaGraphQL(
                  repoPath,
                  item.number,
                  resolvedRepository,
                  connectionId,
                  localGitOptions,
                  false,
                  canonical
                )
              : issueDetails
          if (collapsed) {
            return {
              item: enrichItemDisplayAvatars(item, [
                ...collapsed.participants,
                ...collapsed.assigneeUsers
              ]),
              body: collapsed.body,
              bodyImageUrls: collapsed.bodyImageUrls,
              comments: collapsed.comments,
              assignees: item.assignees?.map((user) => user.login) ?? collapsed.assignees,
              participants: collapsed.participants,
              timelineItems: collapsed.timelineItems
            }
          }
          const [{ body, bodyImageUrls, comments, assignees, timelineItems }, participants] =
            await Promise.all([
              getIssueBodyAndComments(
                repoPath,
                item.number,
                resolvedRepository,
                connectionId,
                localGitOptions,
                canonical
              ),
              getWorkItemParticipants(
                repoPath,
                item,
                resolvedRepository,
                connectionId,
                localGitOptions
              )
            ])
          const mentionParticipants = await getMentionParticipants(
            repoPath,
            item,
            comments,
            participants,
            resolvedRepository,
            connectionId,
            localGitOptions
          )
          return {
            item: enrichItemDisplayAvatars(item, mentionParticipants),
            body,
            bodyImageUrls,
            comments,
            assignees: item.assignees?.map((user) => user.login) ?? assignees,
            participants: mentionParticipants,
            timelineItems
          }
        })
      }

      // Nested client reads own their semaphore permits, so they stay outside these permits.
      const detailContext = withWorkItemDetailsPermit(() =>
        getPRDetailContext(repoPath, item.number, resolvedRepository, connectionId, localGitOptions)
      )
      const metadataRead = detailContext.then(
        ({ metadata }) =>
          metadata ??
          withWorkItemDetailsPermit(() =>
            getPRMetadata(repoPath, item.number, resolvedRepository, connectionId, localGitOptions)
          )
      )
      // Start checks immediately using item.headSha without waiting for detailContext/metadataRead.
      const checksRead = getPRChecksForDetails(
        repoPath,
        item.number,
        item.headSha,
        resolvedRepository,
        canonical,
        connectionId,
        localGitOptions
      )
      const detailReads = Promise.all([
        detailContext,
        metadataRead,
        withWorkItemDetailsPermit(() =>
          getPRFiles(repoPath, item.number, resolvedRepository, connectionId, localGitOptions, {
            noCache: canonical
          })
        ),
        resolvedRepository
          ? getPRComments(
              repoPath,
              item.number,
              // An explicit refresh must not join or reuse a read that started before it.
              { prRepo: resolvedRepository, noCache: canonical },
              connectionId,
              ...localGitOptionArgs(localGitOptions)
            )
          : Promise.resolve([])
      ])
      const participantsRead = detailReads.then(([{ participants }, , , comments]) =>
        withWorkItemDetailsPermit(() =>
          getMentionParticipants(
            repoPath,
            item,
            comments,
            participants,
            resolvedRepository,
            connectionId,
            localGitOptions
          )
        )
      )
      const [
        [{ viewedStates }, metadata, files, comments],
        { checks, summary },
        mentionParticipants
      ] = await Promise.all([detailReads, checksRead, participantsRead])
      const headSha = metadata.headSha ?? item.headSha

      return {
        item: enrichItemDisplayAvatars(
          {
            ...item,
            ...(resolvedRepository ? { prRepo: resolvedRepository } : {}),
            checksSummary:
              summary &&
              item.number === number &&
              summary.headSha === normalizePRCheckHeadSha(headSha) &&
              summary.headSha === normalizePRCheckHeadSha(item.headSha)
                ? summary.value
                : undefined
          },
          mentionParticipants
        ),
        body: metadata.body,
        bodyImageUrls: metadata.bodyImageUrls,
        comments,
        headSha: metadata.headSha,
        baseSha: metadata.baseSha,
        pullRequestId: viewedStates?.pullRequestId,
        checks,
        files: files === null ? undefined : mergePRFileViewedStates(files, viewedStates),
        filesUnavailable: files === null,
        participants: mentionParticipants
      }
    },
    expectedGhAccount
  )
}
