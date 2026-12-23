import { useAppStore } from '@/store'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { notifyWorkbenchError } from './error-feedback'
import { openManagedProject, useManagedDestination } from './project-destination'
import { useManagedProject } from './use-managed-project'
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
  const { id, view, goalId } = destination
  const { data, anchor, current, owner, reload, save, failed } = useManagedProject(id)
  const changing = useAppStore((s) => s.activeModal === 'add-repo')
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
  const additions = !!current && current.repositories.length > data.manifest.repositories.length
  const edit: ManagedProject['edit'] = (workflow, version) => {
    if (additions) {
      openManagedProject(id, 'update')
      return
    }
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
  const versionPage = ['version', 'plan', 'acceptance', 'tasks'].includes(view)
  return (
    <ManagedProvider
      id={id}
      data={data}
      owner={owner ? anchor : undefined}
      current={current}
      edit={edit}
      refresh={reload}
    >
      {versionPage ? <ManagedVersionPage /> : <OverviewPage />}
      {(view === 'link' || view === 'update' || (view === 'settings' && additions)) && (
        <ProjectRepositoriesDialog
          key={data.project.associationKey + view}
          data={data}
          owner={owner}
          current={current}
          reload={reload}
          save={save}
          linking={view === 'link'}
          focus={goalId}
          close={() => {
            if (!changing) {
              openManagedProject(id)
            }
          }}
        />
      )}
    </ManagedProvider>
  )
}
