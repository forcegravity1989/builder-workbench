// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { TeamSettingsDialog } from '@/workbench/TeamSettingsDialog'
import { rememberTeamBinding, teamDirectoryRevision } from '@/workbench/team-hosts'
import type { TeamDirectory } from '../../../../../shared/team-directory'
import { teamDirectorySwrCache } from '../../../../../shared/team-settings-loading'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Project, ProjectHostSetup } from '../../../../../shared/project/project-types'
import { projectHostSetupProjectionFromRepos } from '../../../../../shared/project/host-setup/project-host-setup-projection'
import type {
  ProjectServiceRequest,
  PublishedProject
} from '../../../../../shared/workbench/team-project'

let sequence = 0
const original = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState({
    repos: original.repos,
    projects: original.projects,
    projectHostSetups: original.projectHostSetups
  })
  localStorage.clear()
  vi.unstubAllGlobals()
})

function setup(failure?: 'activate' | 'markTeam' | 'readback' | 'timeout' | 'host-write') {
  const key = ++sequence
  const memberId = 'sample-member'
  const binding = { groupId: `${1000 + key}`, spaceId: `${2000 + key}`, name: '示例团队' }
  const repo: Repo = {
    id: `folder-${key}`,
    path: `/samples/folder-${key}`,
    kind: 'folder',
    displayName: '多仓样例',
    badgeColor: 'blue',
    addedAt: 0
  }
  const project: Project = {
    id: `project-${key}`,
    displayName: repo.displayName,
    badgeColor: 'blue',
    kind: 'folder',
    sourceRepoIds: [repo.id],
    createdAt: 0,
    updatedAt: 0,
    members: ['one', 'two'].map((name) => ({
      id: name,
      kind: 'git',
      displayName: name,
      sourcePath: `${repo.path}/${name}`,
      gitRemoteIdentity: {
        remoteName: 'origin',
        remoteUrl: `https://example.test/demo/${name}.git`,
        canonicalKey: `example.test/demo/${name}`
      }
    }))
  }
  const hostSetup: ProjectHostSetup = {
    id: `setup-${key}`,
    projectId: project.id,
    hostId: 'local',
    repoId: repo.id,
    path: repo.path,
    displayName: repo.displayName,
    kind: 'folder',
    setupState: 'ready',
    setupMethod: 'imported-existing-folder',
    createdAt: 0,
    updatedAt: 0
  }
  const single: Repo = {
    ...repo,
    kind: 'git',
    id: `single-${key}`,
    displayName: '单仓样例',
    path: `/samples/single-${key}`,
    projectVisibility: 'team',
    gitRemoteIdentity: {
      remoteName: 'origin',
      remoteUrl: 'https://example.test/demo/book.git',
      canonicalKey: 'example.test/demo/book'
    }
  }
  const catalog = projectHostSetupProjectionFromRepos([single])
  useAppStore.setState({
    repos: [single, repo],
    projects: [...catalog.projects, project],
    projectHostSetups: [...catalog.setups, hostSetup]
  })
  rememberTeamBinding(binding.groupId, binding.spaceId, binding.name)
  const initialRevision = teamDirectoryRevision()
  let directory: TeamDirectory = {
    schema_version: 1,
    team_group_id: binding.groupId,
    team_space_id: binding.spaceId,
    identity_source: 'welink-cli',
    projects: [],
    hosts: [{ member_id: memberId, name: '成员甲', identity_source: 'welink-cli' }]
  }
  let fileVersion = 1
  let failNext = failure
  const readDirectory = vi.fn(async () => {
    return {
      directory: structuredClone(directory),
      fileId: `file-${fileVersion}`,
      currentMemberId: memberId
    }
  })
  const writeDirectory = vi.fn(
    async (
      ...[next, base, baseDirectory, writer]: Parameters<
        typeof window.api.teamCollaboration.writeDirectory
      >
    ) => {
      if (failNext === 'host-write' || base !== `file-${fileVersion}`) {
        throw new Error('团队目录刚被其他成员更新，你的修改没有保存。')
      }
      expect(baseDirectory).toEqual(directory)
      expect(writer).toBe(memberId)
      directory = structuredClone(next)
      if (fileVersion === 1 && next.hosts[0].orca_endpoint) {
        directory.hosts.push({
          member_id: 'other-member',
          name: 'Other member',
          identity_source: 'welink-cli'
        })
      }
      fileVersion += 1
      if (failNext === 'readback' || failNext === 'timeout') {
        const reason =
          failNext === 'timeout'
            ? '未能确认团队目录是否已保存。响应超时，请稍后核对。'
            : '未能确认团队目录是否已保存。WeLink 请求过于频繁，请稍后核对。'
        failNext = undefined
        throw new Error(reason)
      }
      return { fileId: `file-${fileVersion}`, directory: structuredClone(directory) }
    }
  )
  // Deliberately don't model the server's inventory dedupe. Verify the renderer reuses the ID itself.
  const published = new Map<string, PublishedProject>()
  const projectRequest = vi.fn(async (args: ProjectServiceRequest) => {
    if (args.action === 'prepare') {
      const row = published.get(args.id) ?? {
        id: args.id,
        name: args.manifest.name,
        revision: null,
        validUntil: 2_000_000_000_000,
        associationKey: 'demo'
      }
      published.set(args.id, row)
      return row
    }
    if (args.action !== 'activate' || !published.has(args.id)) {
      throw new Error('Unexpected project request')
    }
    if (failNext === 'activate') {
      failNext = undefined
      throw new Error('示例项目发布连接失败，请重试。')
    }
    const row = {
      ...published.get(args.id)!,
      revision: 'published',
      files: { '.bw/repositories.json': JSON.stringify(args.manifest) }
    }
    published.set(args.id, row)
    return row
  })
  const updateRepo = vi.fn(async () => {
    if (failNext === 'markTeam') {
      failNext = undefined
      throw new Error('Fixture local project update failed')
    }
    return { ...repo, projectVisibility: 'team' as const }
  })
  const syncHosts = vi.fn(
    async (_args: Parameters<typeof window.api.teamCollaboration.syncHosts>[0]) => ({
      added: 1,
      updated: 0,
      failed: 0
    })
  )
  const listHosts = vi.fn(async () => [])
  vi.stubGlobal('api', {
    teamCollaboration: { readDirectory, writeDirectory, project: projectRequest, syncHosts },
    repos: { update: updateRepo },
    runtimeEnvironments: { list: listHosts }
  })
  render(
    <TooltipProvider>
      <TeamSettingsDialog open binding={binding} onOpenChange={() => {}} />
    </TooltipProvider>
  )
  return {
    binding,
    existing: {
      repo_id: 'example.test/demo/book',
      source: { member_id: memberId, local_repo_id: single.id }
    },
    readDirectory,
    writeDirectory,
    projectRequest,
    syncHosts,
    listHosts,
    updateRepo,
    remote: () => directory,
    notifications: () => teamDirectoryRevision() - initialRevision
  }
}

async function editHost() {
  fireEvent.change(await screen.findByRole('textbox', { name: '成员甲 的 Orca 地址' }), {
    target: { value: 'orca://pair/example-new' }
  })
}

async function selectProject() {
  fireEvent.click(await screen.findByRole('button', { name: '登记项目' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /多仓样例/ }))
  expect(screen.getByRole('checkbox', { name: /多仓样例/, checked: true })).toBeTruthy()
}

function clickSave() {
  fireEvent.click(screen.getByRole('button', { name: '确认登记并保存到群空间' }))
}

async function expectSaved(fixture: ReturnType<typeof setup>, notifications = 1, count = 1) {
  await screen.findByText('已登记团队项目并保存到 WeLink 群空间')
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(fixture.remote().projects).toHaveLength(count)
  await waitFor(() => expect(fixture.listHosts).toHaveBeenCalledTimes(notifications))
  expect(fixture.notifications()).toBe(notifications)
}

it.each(['先改主机', '先勾项目'])('%s后点底部保存：登记、读回及通知各一次', async (order) => {
  const fixture = setup()
  if (order === '先改主机') {
    await editHost()
    await selectProject()
  } else {
    await selectProject()
    await editHost()
  }
  clickSave()
  await expectSaved(fixture)
  expect(fixture.writeDirectory.mock.calls.map(([, version]) => version)).toEqual([
    'file-1',
    'file-2'
  ])
  expect(fixture.readDirectory).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Other member')).toBeTruthy()
  const { groupId, spaceId } = fixture.binding
  expect(
    teamDirectorySwrCache.read(groupId, spaceId, { storage: localStorage })?.directory
  ).toEqual(fixture.remote())
  expect(fixture.remote().hosts[0].orca_endpoint).toBe('orca://pair/example-new')
  expect(fixture.syncHosts.mock.calls[0][0].preloadedDirectories?.[0].directory).toEqual(
    fixture.remote()
  )
})

it.each(['activate', 'markTeam'] as const)(
  '目录确认后 %s 失败只续办原批次，另一端撤销则停止',
  async (failure) => {
    const fixture = setup(failure)
    if (failure === 'activate') {
      await editHost()
    }
    await selectProject()
    if (failure === 'markTeam') {
      fireEvent.click(screen.getByRole('checkbox', { name: /单仓样例/ }))
      // A peer registered this exact source after the dialog opened.
      fixture.remote().projects = [fixture.existing]
    }
    clickSave()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      failure === 'activate'
        ? '主机配置已保存到群空间，但项目登记未完成。示例项目发布连接失败'
        : '群目录已保存，但本机项目类型未更新'
    )
    expect(screen.queryByText('已登记团队项目并保存到 WeLink 群空间')).toBeNull()
    expect(screen.getByRole('checkbox', { name: /多仓样例/, checked: true })).toBeTruthy()
    const { groupId, spaceId } = fixture.binding
    const cached = teamDirectorySwrCache.read(groupId, spaceId, { storage: localStorage })
    expect(cached?.fileId).toBe(failure === 'activate' ? 'file-3' : 'file-2')
    expect(cached?.directory).toEqual(fixture.remote())
    expect(fixture.syncHosts.mock.calls[0][0].preloadedDirectories?.[0].directory).toEqual(
      fixture.remote()
    )
    if (failure === 'activate') {
      expect(screen.getByRole('checkbox', { name: /单仓样例/ }).hasAttribute('disabled')).toBe(true)
    }
    const entries = fixture.remote().projects
    const entry = entries.at(-1)!
    const requests = fixture.projectRequest.mock.calls.length
    const updates = fixture.updateRepo.mock.calls.length
    if (failure === 'markTeam') {
      expect(entries).toEqual([fixture.existing, entry])
      // Removing only the already completed row must also block the pending one.
      fixture.remote().projects = [entry]
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      fireEvent.click(await screen.findByRole('button', { name: '查看最新内容' }))
      expect(fixture.updateRepo).toHaveBeenCalledTimes(updates)
      expect(fixture.projectRequest).toHaveBeenCalledTimes(requests)
      expect(fixture.writeDirectory).toHaveBeenCalledTimes(1)
      fireEvent.click(await screen.findByRole('button', { name: '返回编辑' }))
    }
    fixture.remote().projects = entries.filter((row) => row !== entry)
    fireEvent.click(
      await screen.findByRole('button', {
        name: failure === 'markTeam' ? '完成项目登记' : '重试'
      })
    )
    const review = await screen.findByRole('button', { name: '查看最新内容' })
    expect(screen.getByRole('alert').textContent).toContain('登记来源已变化')
    expect(screen.queryByText('已登记团队项目并保存到 WeLink 群空间')).toBeNull()
    expect(fixture.remote().projects).not.toContainEqual(entry)
    expect(fixture.writeDirectory).toHaveBeenCalledTimes(failure === 'activate' ? 2 : 1)
    expect(fixture.projectRequest).toHaveBeenCalledTimes(requests)
    expect(fixture.updateRepo).toHaveBeenCalledTimes(updates)
    fireEvent.click(review)
    fireEvent.click(await screen.findByRole('button', { name: '返回编辑' }))

    // Only restoring the exact source lets the original operation finish.
    fixture.remote().projects = entries
    fireEvent.click(await screen.findByRole('button', { name: '完成项目登记' }))
    await expectSaved(fixture, 2, entries.length)
    expect(
      fixture.projectRequest.mock.calls.filter(([req]) => req.action === 'activate')
    ).toHaveLength(failure === 'activate' ? 2 : 1)
    expect(fixture.remote().projects).toEqual(entries)
    expect(fixture.writeDirectory).toHaveBeenCalledTimes(failure === 'activate' ? 2 : 1)
    expect(new Set(fixture.projectRequest.mock.calls.map(([request]) => request.id)).size).toBe(1)
  }
)

it.each(['readback', 'timeout'] as const)(
  '远端写成功但 %s 失败时先只读核对，再完成原项目登记',
  async (failure) => {
    const fixture = setup(failure)
    await selectProject()
    clickSave()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(failure === 'timeout' ? '响应超时' : '请求过于频繁')
    expect(screen.getByRole('checkbox', { name: /多仓样例/, checked: true })).toBeTruthy()
    expect(fixture.notifications()).toBe(0)
    expect(fixture.updateRepo).not.toHaveBeenCalled()
    expect(fixture.projectRequest.mock.calls.map(([args]) => args.action)).toEqual(['prepare'])
    expect(screen.queryByText('已登记团队项目并保存到 WeLink 群空间')).toBeNull()
    const [entry] = fixture.remote().projects
    fireEvent.click(screen.getByRole('button', { name: '核对保存结果' }))
    const finish = await screen.findByRole('button', { name: '完成项目登记' })
    expect(fixture.readDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ preview: true, refresh: true })
    )
    expect(fixture.writeDirectory).toHaveBeenCalledTimes(1)
    expect(fixture.updateRepo).not.toHaveBeenCalled()
    expect(fixture.projectRequest.mock.calls.map(([args]) => args.action)).toEqual(['prepare'])
    if (failure === 'timeout') {
      fixture.remote().projects = []
      fireEvent.click(finish)
      expect((await screen.findByRole('alert')).textContent).toContain('登记来源已变化')
      expect(fixture.updateRepo).not.toHaveBeenCalled()
      expect(fixture.writeDirectory).toHaveBeenCalledTimes(1)
      expect(fixture.projectRequest.mock.calls.map(([args]) => args.action)).toEqual(['prepare'])
      return
    }
    fireEvent.click(finish)
    await expectSaved(fixture)
    expect(fixture.remote().projects).toEqual([entry])
    expect(fixture.writeDirectory).toHaveBeenCalledTimes(1)
    expect(new Set(fixture.projectRequest.mock.calls.map(([request]) => request.id)).size).toBe(1)
  }
)

it('主机写冲突先停止，保留主机编辑与项目勾选', async () => {
  const fixture = setup('host-write')
  await editHost()
  await selectProject()
  await act(async () => clickSave())
  expect((await screen.findByRole('alert')).textContent).toContain('团队目录刚被其他成员更新')
  fireEvent.click(screen.getByRole('button', { name: '查看最新内容' }))
  fireEvent.click(await screen.findByRole('button', { name: '返回编辑' }))
  expect(fixture.writeDirectory).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('checkbox', { name: /多仓样例/, checked: true })).toBeTruthy()
  const hostInput = screen.getByRole('textbox', { name: '成员甲 的 Orca 地址' })
  expect(hostInput instanceof HTMLInputElement && hostInput.value).toBe('orca://pair/example-new')
  expect(fixture.projectRequest).not.toHaveBeenCalled()
  expect(fixture.notifications()).toBe(0)
})
