import { toast } from 'sonner'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import { openProjectMaterialSession } from './project-material-session'
import { serializeEdit, type Editing, type EditTarget } from './project-material-edit'

export async function saveManagedMaterial({
  anchorId,
  manifest,
  target,
  edit,
  action,
  raw
}: {
  anchorId: string
  manifest: ProjectManifest
  target: EditTarget
  edit: Editing
  action: 'save' | 'archive' | 'session'
  raw?: string
}): Promise<Editing> {
  const { data, workflow } = target
  const { version, snapshot } = edit
  const local = data.project.id.startsWith('local:')
  const archive = action === 'archive'
  const api = window.api.teamCollaboration
  const saved = await api.projectMaterial(
    {
      action: archive ? 'archive' : 'save',
      workflow,
      anchorId,
      version,
      raw: raw ?? (await serializeEdit(edit, data.project.id, archive)),
      expectedHead: snapshot.head,
      expectedRevision: snapshot.draft?.revision ?? null
    },
    local ? undefined : data.project.id,
    data.revision
  )
  if (!saved) {
    throw new Error('未读回刚才保存的资料。')
  }
  if (saved.warning) {
    toast.warning(saved.warning)
  }
  if (archive && !local) {
    try {
      await api.project({
        action: 'publish',
        id: data.project.id,
        base: data.revision,
        head: saved.head,
        path: edit.path,
        anchorId,
        manifest
      })
    } catch (error) {
      throw new Error(
        `本机已归档，团队还未更新。请核对后重试。${error instanceof Error ? error.message : ''}`
      )
    }
  }
  if (action === 'session') {
    await openProjectMaterialSession(anchorId, workflow, version, snapshot)
  }
  return { ...edit, snapshot: { ...snapshot, ...saved } }
}
