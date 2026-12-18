import { useState } from 'react'
import { Plus, UsersRound } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { formatTeamDisplayName, normalizeTeamName } from '../../../shared/team-name'
import { TeamSettingsDialog } from './TeamSettingsDialog'
import { useTeamBindings, type TeamBinding } from './team-hosts'
import { WorkbenchIconButton } from './WorkbenchIconButton'

export function ProjectWallTeamSettings({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const [binding, setBinding] = useState<TeamBinding | null>(null)
  const teams = useTeamBindings()
  const showSettings = (team: TeamBinding | null): void => {
    setBinding(team)
    onOpenChange(true)
  }
  const trigger = (
    <WorkbenchIconButton
      label="团队设置"
      icon={UsersRound}
      data-workbench-team-settings
      onClick={teams.length ? undefined : () => showSettings(null)}
    />
  )
  return (
    <>
      {teams.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {teams.map((team) => {
              const normalizedName = normalizeTeamName(team.name, team.groupId)
              const duplicateName =
                normalizedName &&
                teams.some(
                  (other) =>
                    other !== team &&
                    normalizeTeamName(other.name, other.groupId) === normalizedName
                )
              return (
                <DropdownMenuItem key={team.groupId} onSelect={() => showSettings(team)}>
                  <span className="max-w-64 truncate">{formatTeamDisplayName(team)}</span>
                  {duplicateName && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      群 ID {team.groupId}
                    </span>
                  )}
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => showSettings(null)}>
              <Plus /> 添加团队
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        trigger
      )}
      {open && <TeamSettingsDialog open binding={binding} onOpenChange={onOpenChange} />}
    </>
  )
}
