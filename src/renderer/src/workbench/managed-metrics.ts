import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import {
  projectMaterialRepoId,
  PROJECT_METRICS_PATH
} from '../../../shared/workbench/project-material'
import type { ManagedProject } from './ManagedProjectContext'
import { notifyWorkbenchError } from './error-feedback'
import { materialAgent } from './project-material-session'
import { shareManagedMaterial } from './share-managed-material'
import { closeProjectPage } from './project-page-state'
import { nativeWorkspaceScope } from './version-cycle/native-workspace'
import { prepareMetricsSession } from './version-cycle/metrics-setup'

async function metricsHome(repoId: string) {
  const state = useAppStore.getState()
  if (!state.repos.some((repo) => repo.id === repoId)) {
    await state.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
  }
  const ready = await state.fetchWorktrees(repoId, {
    executionHostId: 'local',
    requireAuthoritative: true
  })
  const home =
    ready &&
    useAppStore
      .getState()
      .allWorktrees()
      .find(
        (tree) =>
          tree.repoId === repoId &&
          tree.isMainWorktree &&
          nativeWorkspaceScope(tree).hostId === 'local'
      )
  if (!home) {
    throw new Error('项目资料工作区尚未就绪。')
  }
  return { baseScope: nativeWorkspaceScope(home), baseWorktreeId: home.id }
}

export function useManagedMetrics(project: ManagedProject | null) {
  const anchorId = project?.owner?.id
  const revision = project?.data.revision
  const [home, setHome] = useState<Awaited<ReturnType<typeof metricsHome>>>()
  const [busy, setBusy] = useState(false)
  const repoId = anchorId && projectMaterialRepoId(anchorId)
  useEffect(() => {
    if (!repoId || !revision || revision === 'empty') {
      return
    }
    let disposed = false
    void metricsHome(repoId).then(
      (value) => {
        if (!disposed) {
          setHome(value)
        }
      },
      (error) => {
        if (!disposed) {
          notifyWorkbenchError('无法读取项目指标', error, '请重新打开总览。')
        }
      }
    )
    return () => {
      disposed = true
    }
  }, [repoId, revision])
  async function run(submit: boolean) {
    if (!anchorId || !project?.current || busy) {
      return
    }
    setBusy(true)
    try {
      const request = { anchorId, workflow: 'metrics' } as const
      const material = window.api.teamCollaboration.projectMaterial
      if (!submit) {
        const repo = await material({ anchorId, action: 'ensure' })
        if (!repo || repo.repo.id !== repoId) {
          throw new Error('请核对本机项目。')
        }
        const { baseScope, baseWorktreeId } = await metricsHome(repoId)
        await prepareMetricsSession({ baseScope, agent: await materialAgent(baseWorktreeId) })
        closeProjectPage()
        return
      }
      const source = await material({ ...request, action: 'read' })
      const raw = source?.draft?.raw ?? source?.files[PROJECT_METRICS_PATH]
      if (!source || !raw) {
        throw new Error('请先配置项目指标。')
      }
      const saved = await material({
        ...request,
        action: 'archive',
        raw,
        expectedHead: source.head,
        expectedRevision: source.draft?.revision ?? null
      })
      if (!saved) {
        throw new Error('请核对本机项目资料。')
      }
      try {
        await shareManagedMaterial(anchorId, project.current, saved.head, PROJECT_METRICS_PATH)
      } finally {
        project.refresh()
      }
    } catch (error) {
      notifyWorkbenchError(
        submit ? '项目指标提交失败' : '无法打开指标配置会话',
        error,
        '请核对项目资料后重试。'
      )
    } finally {
      setBusy(false)
    }
  }
  return {
    home: home?.baseScope.repoId === repoId ? home : undefined,
    busy,
    setup: () => void run(false),
    submit: () => void run(true)
  }
}
