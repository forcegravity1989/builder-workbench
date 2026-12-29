// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { openIssueWorkspaceOrStart } from '@/workbench/issue-start-action'
import { buildTrustedComposerIssueCommand } from './composer-issue-command'

vi.mock('@/workbench/workspace-create-prefetch', () => ({ prefetchWorkspaceCreateBase: vi.fn() }))
vi.mock('@/diagnostics/telemetry/telemetry', () => ({ track: vi.fn() }))

it('同号议题分别带入原仓与中文标题，空命令不生成终端指令', () => {
  const saved = useAppStore.getState()
  const openModal = vi.fn()
  useAppStore.setState({ openModal, allWorktrees: () => [] })
  try {
    for (const provider of ['github', 'codehub'] as const) {
      const repoId = `${provider}-repo`
      const source = {
        kind: 'task-source',
        provider,
        repoId,
        hostId: 'local',
        projectId: 'parent'
      } as const
      const repo =
        provider === 'github' ? 'https://github.com/org/a' : 'https://codehub-g.huawei.com/org/b'
      const url = `${repo}/issues/18`
      const title = '核对提交结果'
      const task = {
        source,
        reference: { provider, repository: repo, number: 18, goalId: 'g1' },
        title,
        iid: 18,
        url,
        state: 'open',
        readAt: '2026-01-01T00:00:00Z'
      }
      openModal.mockClear()
      expect(openIssueWorkspaceOrStart({ task, version: '1.0' })).toBe(true)
      expect(openModal).toHaveBeenCalledExactlyOnceWith(
        'new-workspace-composer',
        expect.objectContaining({
          linkedWorkItem: { provider, type: 'issue', number: 18, title, url, repoId },
          taskSourceContext: source,
          initialRepoId: repoId,
          enableIssueAutomation: true,
          workbenchCreation: expect.objectContaining({ repoId, version: '1.0', goalId: 'g1' })
        })
      )
      const command = (template: string) =>
        buildTrustedComposerIssueCommand({
          provider,
          enabled: true,
          issueNumber: 18,
          artifactUrl: url,
          template,
          trustDecision: 'run'
        })
      expect(command('  ')).toBeUndefined()
      expect(command('read {{artifact_url}}')).toEqual({ command: `read ${url}` })
    }
  } finally {
    useAppStore.setState(saved, true)
  }
})
