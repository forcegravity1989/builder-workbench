import type { TaskSourceContext } from '../../../shared/work-items/task-source-context'
import { beforeEach, expect, it, vi } from 'vitest'
const { state, rpc, local } = vi.hoisted(() => ({
  state: {
    repos: [
      {
        id: 'repo-1',
        path: '/repo',
        executionHostId: 'runtime:owner',
        gitRemoteIdentity: { remoteUrl: 'https://codehub.example/group/repo.git' }
      }
    ],
    settings: { activeRuntimeEnvironmentId: 'other' },
    workbench: true
  },
  rpc: vi.fn(),
  local: vi.fn()
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => state } }))
vi.mock('@/workbench/is-workbench-shell', () => ({ isWorkbenchShell: () => state.workbench }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))
import { codehubApi, createCodeHubApi, createTaskPageCodeHubApi } from './codehub-api'
import {
  codehubDetailCache,
  ensureCodehubDetailFresh,
  getCodehubDetailCacheKey
} from '../components/task-page/codehub/codehub-detail-cache'
const sourceContext: TaskSourceContext = {
  kind: 'task-source',
  provider: 'codehub',
  projectId: 'project',
  hostId: 'runtime:owner',
  repoId: 'repo-1',
  providerIdentity: { provider: 'codehub', host: 'codehub.example', project: 'group/repo' }
}
beforeEach(() => {
  vi.stubGlobal('window', {
    api: {
      codehub: {
        setIssueState: local,
        listTasks: local,
        viewer: local,
        viewTask: local,
        listComments: async () => []
      }
    }
  })
  rpc.mockReset()
  local.mockReset()
  state.repos = [
    {
      id: 'repo-1',
      path: '/repo',
      executionHostId: 'runtime:owner',
      gitRemoteIdentity: { remoteUrl: 'https://codehub.example/group/repo.git' }
    }
  ]
  state.settings.activeRuntimeEnvironmentId = 'other'
  state.workbench = true
})
it('routes to the repo owner by default and stays local for task reads or local repos', async () => {
  const args = { repoId: 'repo-1', repoPath: '/repo', iid: 12, state: 'closed' as const }
  await codehubApi.setIssueState(args)
  expect(rpc).toHaveBeenCalledWith(
    { kind: 'environment', environmentId: 'owner' },
    'codehub.setIssueState',
    args,
    { timeoutMs: 60_000 }
  )
  expect(local).not.toHaveBeenCalled()
  await codehubApi.viewer({ repoId: args.repoId, repoPath: args.repoPath })
  expect(rpc).toHaveBeenLastCalledWith(
    { kind: 'environment', environmentId: 'owner' },
    'codehub.viewer',
    { repoId: args.repoId, repoPath: args.repoPath },
    { timeoutMs: 60_000 }
  )
  const bound = createCodeHubApi({
    kind: 'task-source',
    provider: 'codehub',
    projectId: 'project',
    hostId: 'runtime:review-source',
    repoId: 'native-repo'
  })
  state.settings.activeRuntimeEnvironmentId = 'different-host'
  await bound.setIssueState(args)
  expect(rpc).toHaveBeenLastCalledWith(
    { kind: 'environment', environmentId: 'review-source' },
    'codehub.setIssueState',
    { ...args, repoId: 'native-repo' },
    { timeoutMs: 60_000 }
  )

  // 本机仓库不因另一个 runtime 获得焦点而改走远端。
  rpc.mockClear()
  state.repos[0].executionHostId = 'local'
  const listArgs = {
    repoId: 'repo-1',
    repoPath: '/repo',
    kind: 'issue' as const,
    state: 'opened' as const
  }
  await codehubApi.listTasks(listArgs)
  expect(local).toHaveBeenCalledWith(listArgs)
  expect(rpc).not.toHaveBeenCalled()
  await codehubApi.viewer({ repoId: listArgs.repoId, repoPath: listArgs.repoPath })
  expect(local).toHaveBeenLastCalledWith({
    repoId: listArgs.repoId,
    repoPath: listArgs.repoPath
  })

  // 任务读取固定本机：即使项目登记行属于 runtime，也走本机 preload。
  state.repos[0].executionHostId = 'runtime:owner'
  await createCodeHubApi(null, { execution: 'local' }).viewer({
    repoId: 'repo-1',
    repoPath: '/repo'
  })
  expect(local).toHaveBeenLastCalledWith({
    repoId: 'repo-1',
    repoPath: '/repo',
    remoteUrl: 'https://codehub.example/group/repo.git'
  })
  expect(rpc).not.toHaveBeenCalled()
})

it('refuses task writes when the registration disagrees with the open detail or list row', async () => {
  const args = { repoId: 'repo-1', repoPath: '/repo', iid: 12, state: 'closed' as const }
  const sourceContext = {
    kind: 'task-source' as const,
    provider: 'codehub' as const,
    projectId: 'project',
    hostId: 'runtime:owner' as const,
    repoId: 'repo-1',
    providerIdentity: {
      provider: 'codehub' as const,
      host: 'codehub.example',
      project: 'group/old'
    }
  }
  const detail = createCodeHubApi(sourceContext, { execution: 'local' })
  const row = createCodeHubApi(null, {
    execution: 'local',
    taskRepository: { host: 'codehub.example', project: 'group/old' }
  })

  await expect(detail.setIssueState(args)).rejects.toThrow('CodeHub 仓库来源已变更')
  await expect(row.setIssueState(args)).rejects.toThrow('CodeHub 仓库来源已变更')
  expect(local).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})

it('keeps reads local while selecting the known host among identical repo ids and paths', async () => {
  const repo = state.repos[0]
  state.repos.unshift({
    ...repo,
    executionHostId: 'runtime:other',
    gitRemoteIdentity: { remoteUrl: 'https://codehub.example/group/other.git' }
  })
  state.repos.push({
    ...repo,
    executionHostId: 'local',
    gitRemoteIdentity: { remoteUrl: 'https://codehub.example/group/own.git' }
  })
  const api = createTaskPageCodeHubApi(sourceContext)
  const args = { repoId: 'repo-1', repoPath: '/repo' }
  await api.listTasks({ ...args, kind: 'issue', state: 'all', labels: ['bw:plan:v1.0'] })
  await api.viewer(args)
  // Open #12 locally first. The peer's #12 must not reuse its cached title or link.
  const issue = { ...args, kind: 'issue' as const, iid: 12 }
  const own = {
    ...issue,
    sourceContext: {
      ...sourceContext,
      hostId: 'local' as const,
      providerIdentity: {
        provider: 'codehub' as const,
        host: 'codehub.example',
        project: 'group/own'
      }
    }
  }
  const peer = { ...issue, sourceContext }
  local.mockImplementation(async ({ remoteUrl, iid }) => ({
    title: remoteUrl === repo.gitRemoteIdentity.remoteUrl ? 'Peer issue' : 'Local issue',
    url: `${remoteUrl.replace(/\.git$/, '')}/issues/${iid}`
  }))
  try {
    await ensureCodehubDetailFresh(own)
    await ensureCodehubDetailFresh(peer)
    expect(codehubDetailCache.get(getCodehubDetailCacheKey(own))?.detail).toMatchObject({
      title: 'Local issue',
      url: 'https://codehub.example/group/own/issues/12'
    })
    expect(codehubDetailCache.get(getCodehubDetailCacheKey(peer))?.detail).toMatchObject({
      title: 'Peer issue',
      url: 'https://codehub.example/group/repo/issues/12'
    })
  } finally {
    codehubDetailCache.clear()
  }
  expect(local.mock.calls.map(([input]) => input.remoteUrl)).toEqual([
    repo.gitRemoteIdentity.remoteUrl,
    repo.gitRemoteIdentity.remoteUrl,
    state.repos[2].gitRemoteIdentity.remoteUrl,
    repo.gitRemoteIdentity.remoteUrl
  ])
  expect(rpc).not.toHaveBeenCalled()

  state.workbench = false
  await createTaskPageCodeHubApi(sourceContext).viewer(args)
  expect(rpc).toHaveBeenCalledWith(
    { kind: 'environment', environmentId: 'owner' },
    'codehub.viewer',
    args,
    { timeoutMs: 60_000 }
  )
})

it('accepts equivalent registrations and uses the list row identity for inline writes', async () => {
  state.repos.push({
    ...state.repos[0],
    executionHostId: 'runtime:other',
    gitRemoteIdentity: { remoteUrl: 'git@codehub.example:group/repo.git' }
  })
  const args = { repoId: 'repo-1', repoPath: '/repo', iid: 12, state: 'closed' as const }
  const api = createTaskPageCodeHubApi(null, { host: 'codehub.example', project: 'group/repo' })
  await api.setIssueState(args)
  expect(local).toHaveBeenLastCalledWith({
    ...args,
    remoteUrl: 'https://codehub.example/group/repo.git'
  })

  state.repos[0].gitRemoteIdentity.remoteUrl = 'https://codehub.example/group/different.git'
  await api.setIssueState(args)
  expect(local).toHaveBeenLastCalledWith({
    ...args,
    remoteUrl: 'git@codehub.example:group/repo.git'
  })
  expect(rpc).not.toHaveBeenCalled()
})

it('rejects different remote projects when neither the host nor row identifies one', async () => {
  state.repos.push({
    ...state.repos[0],
    gitRemoteIdentity: { remoteUrl: 'https://codehub.example/group/other.git' }
  })
  const args = { repoId: 'repo-1', repoPath: '/repo' }
  for (const api of [
    createTaskPageCodeHubApi(),
    createTaskPageCodeHubApi(null, { host: 'codehub.example' }),
    createTaskPageCodeHubApi({ ...sourceContext, providerIdentity: null })
  ]) {
    await expect(api.viewer(args)).rejects.toThrow('无法解析 CodeHub 仓库身份')
  }
  expect(local).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})

it('does not switch a stale detail to another host with its former remote', async () => {
  state.repos.push({ ...state.repos[0], executionHostId: 'runtime:other' })
  state.repos[0].gitRemoteIdentity = { remoteUrl: 'https://codehub.example/group/new.git' }
  const api = createTaskPageCodeHubApi(sourceContext)
  const args = { repoId: 'repo-1', repoPath: '/repo', iid: 12, state: 'closed' as const }
  await expect(api.setIssueState(args)).rejects.toThrow('CodeHub 仓库来源已变更')
  state.repos.shift()
  await expect(api.setIssueState(args)).rejects.toThrow('无法解析 CodeHub 仓库身份')
  expect(local).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})

it('fails closed when any candidate on the selected host has an unknown remote', async () => {
  state.repos.push({ ...state.repos[0], gitRemoteIdentity: { remoteUrl: '' } })
  const args = { repoId: 'repo-1', repoPath: '/repo' }
  for (const api of [
    createTaskPageCodeHubApi(),
    createTaskPageCodeHubApi(null, {}),
    createTaskPageCodeHubApi(null, { host: 'codehub.example' }),
    createTaskPageCodeHubApi({ ...sourceContext, providerIdentity: { provider: 'codehub' } }),
    createTaskPageCodeHubApi(sourceContext)
  ]) {
    await expect(api.viewer(args)).rejects.toThrow('无法解析 CodeHub 仓库身份')
  }
  expect(local).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})
