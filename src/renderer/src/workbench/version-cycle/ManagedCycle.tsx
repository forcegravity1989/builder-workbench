import { useManagedMaterialUpdate } from '../managed-material-feedback'
import { useAppStore } from '@/store'
import { useCallback, type ReactNode } from 'react'
import { useProjectAddresses } from '../shared-project-versions'
import { projectMaterialRepoId } from '../../../../shared/workbench/project-material'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { ManagedProvider } from '../ManagedProjectContext'
import { openManagedProject } from '../project-destination'
import { openProjectMaterialSession } from '../project-material-session'
import { useManagedProject } from '../use-managed-project'
import { useManagedTaskPort } from '../managed-task-port'
import { notifyWorkbenchError } from '../error-feedback'
import type { CycleWorkspace } from './cycle-workspace-context'

type Props = { workspace: CycleWorkspace; children: (workspace: CycleWorkspace) => ReactNode }

export function ManagedCycle(props: Props) {
  const scope = props.workspace.context.scope
  const anchor = useAppStore((s) =>
    s.repos.find(
      (row) =>
        row.kind === 'folder' &&
        getRepoExecutionHostId(row) === 'local' &&
        projectMaterialRepoId(row.id) === scope?.repoId
    )
  )
  const addresses = useProjectAddresses()
  const anchorId =
    anchor?.id ??
    Array.from(addresses.values()).find(
      (id) => id.startsWith('shared:') && projectMaterialRepoId(id) === scope?.repoId
    )
  if (!anchorId || scope?.hostId !== 'local' || scope.runtimeOwnerEnvironmentId) {
    return <p className="vc-notice">请从本机项目总览继续。</p>
  }
  const id = `local:${anchorId}`
  return <CycleSource {...props} id={id} key={id} />
}

function CycleSource({ id, workspace, children }: Props & { id: string }) {
  const { owner, current, data, failed, anchor, reload } = useManagedProject(id)
  const { context, workflow } = workspace
  const version = context.version
  const sync = useManagedMaterialUpdate(
    owner,
    id,
    current,
    reload,
    version ? { workflow, version } : undefined
  )
  const taskPort = useManagedTaskPort(id, version, context.taskPort)
  const start = useCallback(async () => {
    if (!owner || !version) {
      return false
    }
    try {
      const snapshot = await window.api.teamCollaboration.projectMaterial({
        action: 'prepare',
        anchorId: owner,
        version,
        workflow
      })
      if (!snapshot) {
        return false
      }
      await openProjectMaterialSession(owner, workflow, version, snapshot)
      return true
    } catch (cause) {
      notifyWorkbenchError('无法打开工作会话', cause, '请核对工作区后重试。')
      return false
    }
  }, [owner, version, workflow])
  if (!data || !owner || !anchor || !current) {
    return (
      <p className="vc-notice">
        {failed || data ? '请回项目总览核对本机资料。' : '正在读取项目资料…'}
      </p>
    )
  }
  return (
    <ManagedProvider
      taskPort={taskPort}
      id={id}
      data={data}
      owner={anchor}
      current={current}
      edit={() => openManagedProject(id)}
      refresh={reload}
    >
      {children({ ...workspace, start, context: { ...context, taskPort, ...sync } })}
    </ManagedProvider>
  )
}
