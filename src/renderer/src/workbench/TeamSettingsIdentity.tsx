import { useEffect, useState, type Ref } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { TeamDirectory } from '../../../shared/team-directory'
import { rememberedTeamBinding, rememberTeamBinding } from './team-hosts'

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
  const remembered = rememberedTeamBinding()
  const rememberedName =
    remembered.groupId === groupId && remembered.spaceId === spaceId ? remembered.name : ''
  const [recovered, setRecovered] = useState<TeamSettingsIdentityProps['binding'] | null>(null)
  const recoveredName =
    recovered?.groupId === groupId && recovered.spaceId === spaceId ? recovered.name : ''
  const name = matchingBinding ? binding.name || rememberedName || recoveredName : ''

  useEffect(() => {
    if (!matchingBinding || name) {
      return
    }
    let active = true
    async function recoverGroupName(): Promise<void> {
      const result = await window.api.teamCollaboration.listGroupSpaces()
      const space = result.ok ? result.spaces.find((option) => option.spaceId === spaceId) : null
      if (!active || !space) {
        return
      }
      const resolved = await window.api.teamCollaboration.resolveGroupSpace({ spaceId })
      const current = rememberedTeamBinding()
      if (
        !active ||
        !resolved.ok ||
        resolved.spaceId !== spaceId ||
        resolved.groupId !== groupId ||
        current.groupId !== groupId ||
        current.spaceId !== spaceId ||
        current.name
      ) {
        return
      }
      rememberTeamBinding(groupId, spaceId, space.name)
      setRecovered({ groupId, spaceId, name: space.name })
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
