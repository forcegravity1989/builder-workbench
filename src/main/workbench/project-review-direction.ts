import { getRepoSshConnectionId } from '../../shared/execution-host/execution-host'
import type {
  ProjectReviewDirection,
  ProjectReviewDirectionRequest
} from '../../shared/workbench/project-review-direction'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { normalizeGitRemoteUrl } from '../../shared/git/remotes/git-remote-identity'
import { resolveWorkbenchGitExecOptions } from './project-git-routing'
import { WorkspaceScopeError } from './workspace-scope-error'
import type { CharterRuntimeHost } from './charter-runtime'
import { serializeCharterSubmission } from './charter-submit-queue'
import {
  projectReviewConfirmation,
  projectReviewSelection,
  readProjectGitRemotes,
  resolveProjectReviewTarget,
  resolveProjectReviewRemotes
} from './project-review-remotes'

export async function projectReviewDirection(
  runtime: CharterRuntimeHost,
  request: ProjectReviewDirectionRequest
): Promise<ProjectReviewDirection> {
  return serializeCharterSubmission(JSON.stringify([request.hostId, request.repoId]), async () => {
    const matches = runtime.listRepos().filter((repo) => repo.id === request.repoId)
    const repo = matches.length === 1 ? matches[0] : null
    if (!repo || repo.kind === 'folder' || getRepoSshConnectionId(repo)) {
      throw new WorkspaceScopeError('invalid-scope', '无法读到当前主机的 Git 项目。')
    }
    const options = resolveWorkbenchGitExecOptions(runtime, repo)
    const git = (args: string[]) =>
      gitExecFileAsync(args, { ...options, cwd: repo.path, timeout: 30_000 })
    const config = ['config', '--local']
    const key = 'monica.reviewRemotes'
    if (request.selection) {
      const selected = await resolveProjectReviewRemotes(git, request.selection)
      if (!selected) {
        throw new Error('请选择可识别的主仓和推送仓，或两处都选 origin 以沿用原提交方式。')
      }
      await git([...config, '--replace-all', key, projectReviewSelection(selected)])
    } else if (request.selection === null) {
      await git([...config, '--unset-all', key]).catch((error: unknown) => {
        if (!(typeof error === 'object' && error && 'code' in error && error.code === 5)) {
          throw error
        }
      })
    }
    const [remotes, manual] = await Promise.all([
      readProjectGitRemotes(git).then(({ targets, pushUrls }) => {
        const names = new Set([...targets.keys(), ...pushUrls.keys()])
        return [...names].map((name) => {
          const urls = pushUrls.get(name)
          const url = urls?.size === 1 ? [...urls.values()][0] : undefined
          return {
            name,
            repository: targets.get(name) ?? null,
            pushRepository:
              targets.get(name)?.toLowerCase() === normalizeGitRemoteUrl(url ?? '')?.toLowerCase()
                ? (targets.get(name) ?? null)
                : null
          }
        })
      }),
      git([...config, '--get', key]).then(
        ({ stdout }) => Boolean(stdout.trim()),
        () => false
      )
    ])
    let route: Awaited<ReturnType<typeof resolveProjectReviewRemotes>> = null
    let sameRepository = false
    let targetBranch: string | null = null
    let targetTrackingRef: string | null = null
    let error: string | null = null
    try {
      route = await resolveProjectReviewRemotes(git, undefined, true)
      sameRepository = Boolean(route && route.target === route.publish)
      if (route && !sameRepository) {
        const { sync, symbolic } = await resolveProjectReviewTarget(
          git,
          repo.worktreeBaseRef ?? null,
          route
        )
        targetBranch = sync.branchName
        targetTrackingRef = symbolic
      }
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason)
    }
    return {
      remotes,
      target: route?.target ?? null,
      publish: route?.publish ?? null,
      targetRepository: sameRepository ? null : (route?.targetUrl ?? null),
      sourceRepository: route && !sameRepository ? normalizeGitRemoteUrl(route.pushUrl) : null,
      targetBranch,
      targetTrackingRef,
      confirmation: projectReviewConfirmation(sameRepository ? null : route, targetBranch),
      manual,
      error
    }
  })
}
