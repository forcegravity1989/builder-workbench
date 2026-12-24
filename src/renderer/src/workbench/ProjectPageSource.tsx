import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { notifyWorkbenchError } from './error-feedback'
import { openManagedProject, useManagedDestination } from './project-destination'
import { useManagedProject, useRepositoryUpdate } from './use-managed-project'
import { ManagedProvider, type ManagedProject } from './ManagedProjectContext'
import { OverviewPage } from './OverviewPage'
import { ManagedVersionPage } from './ManagedVersionPage'
import { ProjectRepositoriesDialog } from './ProjectRepositoriesDialog'
import type { ManagedDestination } from './project-page-location'
import { openManagedWorkflow } from './open-managed-workflow'

export function ProjectPageSource() {
  const destination = useManagedDestination()
  return destination ? (
    <ProjectSource key={destination.id} destination={destination} />
  ) : (
    <OverviewPage />
  )
}

function ProjectSource({ destination }: { destination: ManagedDestination }) {
  const confirm = useConfirmationDialog()
  const { id, view } = destination
  const { data, anchor, current, owner, reload, failed, retry } = useManagedProject(id)
  const versionPage = ['version', 'plan', 'acceptance', 'tasks'].includes(view)
  const { update, unavailable } = useRepositoryUpdate(
    versionPage ? undefined : owner,
    current,
    retry
  )
  if (!data) {
    return (
      <div role="status" className="p-6 text-sm">
        {failed ? (
          <Button onClick={reload} variant="outline">
            项目资料暂不可读，点击重试
          </Button>
        ) : (
          '正在读取项目资料…'
        )}
      </div>
    )
  }
  const edit: ManagedProject['edit'] = (workflow, version) => {
    if (workflow === 'charter' || workflow === 'milestones') {
      openManagedProject(id, workflow === 'charter' ? 'settings' : 'overview')
      return
    }
    if (owner && current && version) {
      void openManagedWorkflow({ owner, current, data, version, workflow, confirm }).catch((e) =>
        notifyWorkbenchError('无法打开工作区', e, '请刷新后重试。')
      )
    }
  }
  return (
    <ManagedProvider
      id={id}
      data={data}
      owner={owner ? anchor : undefined}
      current={current}
      hasRepositoryUpdate={!!update?.additions.length}
      edit={edit}
      refresh={reload}
    >
      {versionPage ? <ManagedVersionPage /> : <OverviewPage />}
      {view === 'update' && (
        <ProjectRepositoriesDialog
          key={data.project.associationKey + view}
          update={update}
          unavailable={unavailable}
          owner={owner}
          current={current}
          reload={reload}
          close={() => openManagedProject(id)}
        />
      )}
    </ManagedProvider>
  )
}
