import { taskSourceRepos } from './project-task-sources'
import { createTaskPageCodeHubApi } from '@/lib/codehub-api'
import {
  lookupGitHubWorkItemByOwnerRepoForSource,
  lookupGitHubWorkItemForSource
} from '@/lib/work-items/github/github-work-item-source-lookup'
import { useAppStore } from '@/store'
import type { TaskPort } from './version-cycle/ports'
import { createTaskPort, type TaskPortDeps } from './task-port'
import { createTaskReferenceReader } from './task-reference-reader'

/** 原生读写依赖单实现：TaskPort 装配与点读消费方（补绑定 Issue 用途）共用同一 wiring。 */
export function nativeTaskPortDeps(): TaskPortDeps {
  return {
    repos: () => taskSourceRepos(useAppStore.getState()),
    lookupGitHubWorkItem: ({ issueSource, ...args }) => {
      if (!issueSource) {
        return lookupGitHubWorkItemForSource(args)
      }
      const sourceContext = args.sourceContext?.localTaskAccount
        ? {
            ...args.sourceContext,
            taskRemoteCandidates: undefined,
            providerIdentity: { provider: 'github' as const, ...issueSource }
          }
        : args.sourceContext
      return lookupGitHubWorkItemByOwnerRepoForSource({
        ...args,
        ...issueSource,
        sourceContext,
        type: 'issue'
      })
    },
    lookupGitHubWorkItems: (args) => window.api.gh.workItemsBatch(args),
    viewCodeHubTask: ({ sourceContext, ...args }) =>
      createTaskPageCodeHubApi(sourceContext).viewTask(args),
    openTaskPage: (data, options) => useAppStore.getState().openTaskPage(data, options),
    now: () => new Date().toISOString()
  }
}

const deps = nativeTaskPortDeps()
export const nativeTaskReferenceReader = createTaskReferenceReader(deps)
const port = createTaskPort(deps, nativeTaskReferenceReader)

export function nativeTaskPort(): TaskPort {
  return port
}
