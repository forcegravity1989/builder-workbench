import { useEffect, useState, type Ref } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { TeamDirectory } from '../../../shared/team-directory'
import { normalizeTeamName } from '../../../shared/team-name'
import { rememberedTeamBindings, rememberTeamBindingName } from './team-hosts'

type TeamSettingsIdentityProps = {
  binding: { groupId: string; spaceId: string; name: string }
  directory: Pick<TeamDirectory, 'team_group_id' | 'team_space_id'>
  editButtonRef: Ref<HTMLButtonElement>
  busy: boolean
  onEdit: () => void
}

export function TeamSettingsIdentity({
  binding,
  directory,
  editButtonRef,
  busy,
  onEdit
}: TeamSettingsIdentityProps): React.JSX.Element {
  const { team_group_id: groupId, team_space_id: spaceId } = directory
  const matchingBinding = binding.groupId === groupId && binding.spaceId === spaceId
  const remembered = rememberedTeamBindings().find(
    (team) => team.groupId === groupId && team.spaceId === spaceId
  )
  const rememberedName = normalizeTeamName(remembered?.name, groupId)
  const [recovered, setRecovered] = useState<TeamSettingsIdentityProps['binding'] | null>(null)
  const recoveredName =
    recovered?.groupId === groupId && recovered.spaceId === spaceId
      ? normalizeTeamName(recovered.name, groupId)
      : ''
  const name = matchingBinding
    ? normalizeTeamName(binding.name, groupId) || rememberedName || recoveredName
    : ''

  useEffect(() => {
    if (!matchingBinding || name) {
      return
    }
    let active = true
    async function recoverGroupName(): Promise<void> {
      const resolved = await window.api.teamCollaboration.resolveGroupSpace({ spaceId })
      if (!active || !resolved.ok || resolved.spaceId !== spaceId || resolved.groupId !== groupId) {
        return
      }
      let nextName = normalizeTeamName(resolved.name, groupId)
      if (!nextName) {
        const result = await window.api.teamCollaboration.listGroupSpaces()
        const space = result.ok ? result.spaces.find((option) => option.spaceId === spaceId) : null
        nextName = normalizeTeamName(space?.name, groupId)
      }
      if (!active || !nextName) {
        return
      }
      const current = rememberedTeamBindings().find(
        (team) => team.groupId === groupId && team.spaceId === spaceId
      )
      if (!current || normalizeTeamName(current.name, groupId)) {
        return
      }
      rememberTeamBindingName(groupId, spaceId, nextName)
      setRecovered({ groupId, spaceId, name: nextName })
    }
    // Older bindings only stored IDs. A failed name lookup leaves those IDs visible.
    void recoverGroupName().catch(() => {})
    return () => {
      active = false
    }
  }, [groupId, matchingBinding, name, spaceId])

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border border-border px-2.5 py-1">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        {name && <span className="truncate text-sm font-medium">{name}</span>}
        <dl className="flex flex-wrap gap-x-4 gap-y-1">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-xs text-muted-foreground">团队群 ID</dt>
            <dd className="font-mono text-sm break-all">{directory.team_group_id}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-xs text-muted-foreground">群空间 ID</dt>
            <dd className="font-mono text-sm break-all">{directory.team_space_id}</dd>
          </div>
        </dl>
      </div>
      <Button
        ref={editButtonRef}
        type="button"
        variant="ghost"
        size="sm"
        className="ml-auto"
        disabled={busy}
        onClick={onEdit}
      >
        <Pencil />
        修改团队
      </Button>
    </div>
  )
}

export function TeamDirectoryFilePreviewDialog({
  open,
  onOpenChange,
  directory
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  directory: TeamDirectory
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>团队目录文件</DialogTitle>
          <DialogDescription className="sr-only">
            当前团队目录将写入群空间的内容。
          </DialogDescription>
        </DialogHeader>
        <pre className="max-h-[50vh] overflow-auto scrollbar-sleek rounded-md bg-muted p-3 text-xs">
          {JSON.stringify(directory, null, 2)}
        </pre>
      </DialogContent>
    </Dialog>
  )
}
