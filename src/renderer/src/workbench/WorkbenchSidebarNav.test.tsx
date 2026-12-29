// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getRepoRowIdentity } from '@/store/repos/repo-host-identity'
import type { Repo } from '../../../shared/repository/repo-types'

const mocks = vi.hoisted(() => ({
  refreshWorkspaceVersionTargets: vi.fn(),
  toastError: vi.fn(),
  navProps: new Map<
    string,
    {
      refreshRevision: number
      onRefreshSettled?: (rowKey: string, revision: number) => void
    }
  >()
}))

vi.mock('sonner', () => ({
  toast: {
    error: mocks.toastError,
    info: vi.fn(),
    warning: vi.fn()
  }
}))

vi.mock('./WorkbenchVersionNav', () => ({
  WorkbenchVersionNav: ({
    repo,
    refreshRevision = 0,
    onRefreshSettled
  }: {
    repo: Repo
    refreshRevision?: number
    onRefreshSettled?: (rowKey: string, revision: number) => void
  }) => {
    const rowKey = getRepoRowIdentity(repo)
    mocks.navProps.set(rowKey, { refreshRevision, onRefreshSettled })
    return <div data-testid={`version-nav-${repo.id}`} data-revision={String(refreshRevision)} />
  }
}))

vi.mock('./SharedVersionNav', () => ({
  SharedVersionNav: ({ project }: { project: { id: string; name: string } }) => (
    <div data-testid={`shared-nav-${project.id}`}>{project.name}</div>
  )
}))

vi.mock('./shared-project-versions', () => ({
  editableProjectId: (id: string) => `local:${id}`,
  projectExecutionRepos: () => [],
  refreshWorkspaceVersionTargets: mocks.refreshWorkspaceVersionTargets,
  useEmptyFolderSources: () => new Map<string, string>(),
  useProjectAddresses: () => new Map<string, string>(),
  useNavigableProjectVersions: () => [
    {
      id: 'shared-team-1',
      name: '共享项目A',
      associationKey: 'assoc-1',
      revision: 'rev-1',
      validUntil: Infinity,
      repositories: ['github.com/acme/shared'],
      plans: [
        {
          schema_version: 3,
          version: 'v1.0.0',
          cycleId: 'c1',
          goals: []
        }
      ]
    }
  ],
  useRefreshWorkspaceVersions: vi.fn()
}))

import { WorkbenchSidebarVersions } from './WorkbenchSidebarNav'
import { VersionCatalogSourceProblem } from './VersionCatalogSourceProblem'

const initialStoreState = useAppStore.getState()

function makeRepo(overrides: Partial<Repo> & Pick<Repo, 'id' | 'path' | 'displayName'>): Repo {
  return {
    badgeColor: '#3b82f6',
    addedAt: 0,
    ...overrides
  }
}

describe('WorkbenchSidebarVersions manual refresh', () => {
  beforeEach(() => {
    mocks.navProps.clear()
    mocks.refreshWorkspaceVersionTargets.mockReset()
    mocks.toastError.mockReset()
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('renders refresh button, refreshes local/remote catalogs and shared projects, blocks duplicate clicks, and surfaces real error reasons', async () => {
    const localRepo = makeRepo({
      id: 'repo-local',
      path: '/workspace/local',
      displayName: 'LocalApp',
      executionHostId: 'local'
    })
    const remoteRepo = makeRepo({
      id: 'repo-remote',
      path: '/workspace/remote',
      displayName: 'RemoteApp',
      connectionId: 'host-2',
      executionHostId: 'ssh:host-2'
    })
    useAppStore.setState({
      repos: [localRepo, remoteRepo],
      filterRepoIds: [],
      activeView: 'terminal'
    })

    let resolveShared!: (value: { errors: string[] }) => void
    mocks.refreshWorkspaceVersionTargets.mockImplementation(
      () =>
        new Promise<{ errors: string[] }>((resolve) => {
          resolveShared = resolve
        })
    )

    render(
      <WorkbenchSidebarVersions visibleWorktrees={[]} visibleRepos={[localRepo, remoteRepo]} />
    )

    const refreshButton = screen.getByRole('button', { name: '刷新版本' })
    expect(refreshButton.getAttribute('title')).toBe('刷新版本')
    expect(refreshButton.hasAttribute('disabled')).toBe(false)
    expect(refreshButton.querySelector('svg')?.getAttribute('class')).toContain('size-3.5')
    expect(screen.getByRole('button', { name: '版本工作区帮助' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '新建版本' })).toBeTruthy()
    expect(
      document.querySelector('[data-workbench-version-section] .group\\/section-header')?.className
    ).toContain('pr-0')

    // Click refresh: triggers both catalog revision bump and shared project refresh.
    fireEvent.click(refreshButton)

    const spinningButton = screen.getByRole('button', { name: '正在刷新版本' })
    expect(spinningButton.hasAttribute('disabled')).toBe(true)
    expect(spinningButton.querySelector('svg')?.getAttribute('class')).toContain('animate-spin')
    expect(screen.getByTestId('version-nav-repo-local').getAttribute('data-revision')).toBe('1')
    expect(screen.getByTestId('version-nav-repo-remote').getAttribute('data-revision')).toBe('1')
    expect(mocks.refreshWorkspaceVersionTargets).toHaveBeenCalledTimes(1)
    expect(mocks.refreshWorkspaceVersionTargets).toHaveBeenCalledWith(['shared-team-1'], {
      throwOnError: true
    })

    // Duplicate click while refreshing is ignored.
    fireEvent.click(spinningButton)
    expect(mocks.refreshWorkspaceVersionTargets).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('version-nav-repo-local').getAttribute('data-revision')).toBe('1')

    // Settling only one catalog keeps the button refreshing until all catalogs + shared settle.
    const localKey = getRepoRowIdentity(localRepo)
    const remoteKey = getRepoRowIdentity(remoteRepo)
    act(() => {
      mocks.navProps.get(localKey)?.onRefreshSettled?.(localKey, 1)
    })
    expect(screen.getByRole('button', { name: '正在刷新版本' }).hasAttribute('disabled')).toBe(true)

    // Settle second catalog and resolve shared refresh with a real rate-limit error.
    await act(async () => {
      mocks.navProps.get(remoteKey)?.onRefreshSettled?.(remoteKey, 1)
      resolveShared({ errors: ['HTTP 429 请求过于频繁，请稍后重试'] })
      await Promise.resolve()
    })

    const readyButton = screen.getByRole('button', { name: '刷新版本' })
    expect(readyButton.hasAttribute('disabled')).toBe(false)
    expect(readyButton.querySelector('svg')?.getAttribute('class') ?? '').not.toContain(
      'animate-spin'
    )
    expect(mocks.toastError).toHaveBeenCalledWith(
      '刷新版本失败：HTTP 429 请求过于频繁，请稍后重试',
      { description: undefined }
    )

    // Host catalog problem surfaces the real error reason directly instead of hiding it in details.
    cleanup()
    const retry = vi.fn()
    render(
      <VersionCatalogSourceProblem
        hostId="local"
        errors={['SSH 主机连接超时（ETIMEDOUT）']}
        loading={false}
        retry={retry}
      />
    )
    expect(screen.getByText(/SSH 主机连接超时（ETIMEDOUT）/)).toBeTruthy()
    expect(document.querySelector('details')).toBeNull()
  })
})
