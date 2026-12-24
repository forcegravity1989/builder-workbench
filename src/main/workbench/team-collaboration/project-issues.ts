import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { parseCodeHubRemote } from '../../../shared/codehub'
import { MaterialVersion } from '../../../shared/workbench/version-material-common'
import { workbenchVersionTaskLabel } from '../../../shared/workbench/task-scope'
import type { ProjectIssue, ProjectIssueResult } from '../../../shared/workbench/project-issues'
import { listCodeHubTasks } from '../../codehub/work-items'
import { ghExecFileAsync } from '../../git/command-runner/hosted-cli/gh-exec-file'
import { acquire, release } from '../../github/execution/github-operation-slots'

const codeHubLimit = 251
const githubLimit = 1001
const githubIssues = lazyZodSchema(() =>
  z.array(
    z.object({
      number: z.number().int().positive(),
      title: z.string(),
      state: z.enum(['OPEN', 'CLOSED']),
      url: z.string().url(),
      labels: z.array(z.object({ name: z.string() })),
      assignees: z.array(z.object({ login: z.string() }))
    })
  )
)

// Validate the batch against one manifest in the IPC handler. Keep individual
// CLI failures separate so an incomplete read cannot become a zero count.
export async function listProjectIssues(
  repositories: string[],
  version: string
): Promise<ProjectIssueResult[]> {
  const results: ProjectIssueResult[] = []
  const queue = [...new Set(repositories)]
  const read = async () => {
    while (queue.length) {
      const repository = queue.shift()
      if (!repository) {
        return
      }
      try {
        const issues = await listRepositoryIssues(repository, version)
        results.push({ repository, issues, readAt: new Date().toISOString() })
      } catch (error) {
        results.push({ repository, error: error instanceof Error ? error.message : '读取失败' })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, read))
  return results
}

async function listRepositoryIssues(repository: string, version: string): Promise<ProjectIssue[]> {
  const label = workbenchVersionTaskLabel(MaterialVersion.parse(version))
  if (
    label.includes(',') ||
    !/^[a-zA-Z0-9][-a-zA-Z0-9.]*(\/[\p{L}\p{N}_-][\p{L}\p{N}._-]*){2,}$/u.test(repository)
  ) {
    throw new Error('版本标签或代码仓地址无法精确查询。')
  }
  const remote = parseCodeHubRemote(repository)
  const limit = remote ? codeHubLimit : githubLimit
  let issues: ProjectIssue[]
  if (remote) {
    try {
      const rows = await listCodeHubTasks({
        remote,
        kind: 'issue',
        state: 'all',
        labels: [label],
        limit
      })
      issues = rows.map((item) => ({
        number: item.iid,
        title: item.title,
        state: item.state,
        url: item.url,
        labels: item.labels,
        assignee: item.assignees[0]
      }))
    } catch {
      throw new Error('CodeHub 读取失败，请检查 codehub-cli 登录、权限或访问限制。')
    }
  } else {
    if (!/^github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/i.test(repository)) {
      throw new Error('当前项目无法确认此代码仓的任务来源。')
    }
    await acquire()
    try {
      const { stdout } = await ghExecFileAsync(
        [
          'issue',
          'list',
          '--repo',
          repository,
          '--state',
          'all',
          '--label',
          label,
          '--limit',
          String(limit),
          '--json',
          'number,title,state,url,labels,assignees'
        ],
        { host: 'github.com' }
      )
      issues = githubIssues.parse(JSON.parse(stdout)).map((item) => ({
        number: item.number,
        title: item.title,
        state: item.state,
        url: item.url,
        labels: item.labels.map(({ name }) => name),
        assignee: item.assignees[0]?.login
      }))
    } catch {
      throw new Error('GitHub 读取失败，请检查 gh 登录、权限或访问限制。')
    } finally {
      release()
    }
  }
  if (
    issues.length >= limit ||
    new Set(issues.map(({ number }) => number)).size !== issues.length ||
    issues.some(
      (item) =>
        !item.labels.some((name) =>
          remote ? name === label : name.toLowerCase() === label.toLowerCase()
        )
    )
  ) {
    throw new Error('版本 Issue 超过读取限制或列表发生变化，无法确认完整结果。')
  }
  return issues
}
