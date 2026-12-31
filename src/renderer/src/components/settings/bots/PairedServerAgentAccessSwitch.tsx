import { Info, Laptop, Server } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import { useTranslate } from '@/i18n/use-translate'
import { hostPlatformDisplayName } from '../../../../../shared/execution-host/host-platform-label'
import type { PairedServerListItem } from '../../../../../shared/rpc-contract/paired-server-asks-params'

const DESKTOP_PLATFORMS = new Set(['darwin', 'win32'])

// Keep both switches centered under the same headings, even when only tasks are available.
const ACCESS_COLUMNS = 'grid w-40 shrink-0 grid-cols-2 place-items-center gap-x-1'
export function PairedServerAgentAccessSwitch({
  taskLabel,
  fileSwitch,
  serverName,
  platform,
  checked,
  onCheckedChange,
  unsupported = false,
  sharedAgentName
}: {
  taskLabel?: string
  fileSwitch?: React.ReactNode
  serverName: string
  /** `process.platform` as the server's status named it; null until read. */
  platform?: string | null
  checked: boolean
  onCheckedChange: (allowed: boolean) => void
  /** The server's Orca can't send these messages: the switch can't turn on until its update, but a
   *  saved allowance still shows on and can be turned off. */
  unsupported?: boolean
  /** A shared agent's host: the agent, named in place of the platform. */
  sharedAgentName?: string
}): React.JSX.Element {
  const t = useTranslate()
  const server = serverName.trim() || t('settings.pairedServerAccess.thisServer', 'this server')
  const Icon = platform && DESKTOP_PLATFORMS.has(platform) ? Laptop : Server
  const taskSwitch = (
    <Switch
      checked={checked}
      disabled={unsupported && !checked}
      aria-label={
        taskLabel ??
        t(
          'settings.pairedServerAccess.switchLabel',
          'Always allow agents on {{server}} to message bots here',
          { server }
        )
      }
      onCheckedChange={onCheckedChange}
    />
  )
  return (
    <SettingsInsetRow
      icon={<Icon />}
      title={<span title={server}>{server}</span>}
      detail={
        unsupported
          ? t('settings.pairedServerAccess.updateServer', 'Update Orca on {{server}}', { server })
          : sharedAgentName
            ? t('settings.pairedServerAccess.sharedAgent', '{{agent}} (shared)', {
                agent: sharedAgentName
              })
            : (hostPlatformDisplayName(platform) ?? undefined)
      }
      end={
        taskLabel ? (
          <div className={ACCESS_COLUMNS}>
            {taskSwitch}
            {fileSwitch ?? (
              <span aria-hidden="true" className="text-muted-foreground">
                —
              </span>
            )}
          </div>
        ) : (
          taskSwitch
        )
      }
    />
  )
}

/** Local collaboration has two independent permissions. Remote hosts keep the message switch. */
export function PairedServerAgentAccessSection({
  servers,
  onChange,
  onFiles
}: {
  servers: readonly PairedServerListItem[]
  onFiles?: (server: PairedServerListItem, allowed: boolean) => void
  onChange: (server: PairedServerListItem, allowed: boolean) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (servers.length === 0) {
    return null
  }
  const tooltip = onFiles
    ? t(
        'settings.pairedServerAccess.permissionsHint',
        'Turn a switch on to always allow that action, or off to ask each time.'
      )
    : t(
        'settings.pairedServerAccess.tooltip',
        'Always allow agents on a computer to message bots here without asking. When off, Orca asks each time.'
      )
  return (
    <SettingsInsetGroup
      title={
        <>
          {onFiles
            ? t('settings.pairedServerAccess.computers', 'Bot collaboration between computers')
            : t('settings.pairedServerAccess.sectionTitle', 'Messages from other computers')}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={tooltip}
                className="grid size-4 place-items-center rounded text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <Info className="size-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6} className="max-w-xs">
              {tooltip}
            </TooltipContent>
          </Tooltip>
        </>
      }
      action={
        onFiles && (
          <div
            className={`${ACCESS_COLUMNS} text-center text-xs font-medium text-muted-foreground`}
          >
            <span>{t('settings.pairedServerAccess.tasksColumn', 'Accept tasks')}</span>
            <span>{t('settings.pairedServerAccess.filesColumn', 'Send files')}</span>
          </div>
        )
      }
    >
      {servers.map((server) => (
        <PairedServerAgentAccessSwitch
          key={server.environmentId}
          serverName={server.serverName}
          taskLabel={
            onFiles
              ? t('settings.pairedServerAccess.acceptTasks', 'Accept Bot tasks from {{server}}', {
                  server: server.serverName
                })
              : undefined
          }
          platform={server.platform}
          checked={server.access === 'allowed'}
          unsupported={server.supported === false}
          sharedAgentName={server.sharedAgentName}
          onCheckedChange={(allowed) => onChange(server, allowed)}
          fileSwitch={
            onFiles && server.fileAccess !== undefined && !server.sharedAgentName ? (
              <Switch
                aria-label={t('settings.pairedServerAccess.sendFiles', 'Send files to {{server}}', {
                  server: server.serverName
                })}
                checked={server.fileAccess === 'allowed'}
                onCheckedChange={(allowed) => onFiles(server, allowed)}
              />
            ) : null
          }
        />
      ))}
    </SettingsInsetGroup>
  )
}
