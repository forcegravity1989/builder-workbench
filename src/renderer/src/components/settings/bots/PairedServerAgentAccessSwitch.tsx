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

/** One paired server's switch: whether its agents may message the bots on a computer. The one
 *  owner of this switch, in that computer's group in Settings › Bots. */
export function PairedServerAgentAccessSwitch({
  serverName,
  platform,
  checked,
  onCheckedChange,
  unsupported = false,
  sharedAgentName
}: {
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
  return (
    <SettingsInsetRow
      icon={<Icon />}
      title={server}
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
        <Switch
          checked={checked}
          disabled={unsupported && !checked}
          aria-label={
            serverName.startsWith('向 ')
              ? serverName
              : t(
                  'settings.pairedServerAccess.switchLabel',
                  'Always allow agents on {{server}} to message bots here',
                  { server }
                )
          }
          onCheckedChange={onCheckedChange}
        />
      }
    />
  )
}

/** "Messages from other computers": one switch per server a computer is paired to; hidden when it
 *  is paired to none. */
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
    ? '接收任务和发送文件分别授权。关闭后每次询问。'
    : t(
        'settings.pairedServerAccess.tooltip',
        'Always allow agents on a computer to message bots here without asking. When off, Orca asks each time.'
      )
  return (
    <SettingsInsetGroup
      title={
        <>
          {onFiles
            ? t('settings.pairedServerAccess.computers', '跨电脑 Bot 协作')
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
    >
      {servers.flatMap((server) => [
        <PairedServerAgentAccessSwitch
          key={server.environmentId}
          serverName={onFiles ? `接受来自 ${server.serverName} 的 Bot 任务` : server.serverName}
          platform={server.platform}
          checked={server.access === 'allowed'}
          unsupported={server.supported === false}
          sharedAgentName={server.sharedAgentName}
          onCheckedChange={(allowed) => onChange(server, allowed)}
        />,
        onFiles && server.fileAccess !== undefined && !server.sharedAgentName && (
          <PairedServerAgentAccessSwitch
            key={`files:${server.environmentId}`}
            serverName={`向 ${server.serverName} 发送文件`}
            checked={server.fileAccess === 'allowed'}
            onCheckedChange={(allowed) => onFiles(server, allowed)}
          />
        )
      ])}
    </SettingsInsetGroup>
  )
}
