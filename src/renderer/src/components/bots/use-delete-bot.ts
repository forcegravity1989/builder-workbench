// Delete bot…, from the sidebar row's menu and from the bot's settings: the same confirm and the same delete.
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { useTranslate } from '@/i18n/use-translate'
import { botHostGeneration } from '@/lib/bot-host-link-read'
import { removeBotFromThisComputer } from '@/lib/bot-catalog-snapshot'
import { useBotHostLabel } from './use-bot-host-label'
import { deleteBot } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import type { Bot } from '../../../../shared/bot-types'
import { botErrorMessage, botFolderDisplay } from './bot-presentation'

/** Deletes one already-confirmed bot and cleans up its home folder workspace. */
export async function deleteConfirmedBot(bot: Bot): Promise<boolean> {
  const home = selectFolderWorkspaceOnHost(
    useAppStore.getState(),
    bot.folderWorkspaceId,
    bot.hostId
  )
  try {
    if (!home) {
      // No home record here (its folder workspace isn't loaded): the bot alone is removed.
      await deleteBot(bot)
      return true
    }
    // The folder-workspace path guards unsaved files and clears the home's tabs; the bot owns the removal.
    // It reports a failed removal only as false, so the host's refusal is kept for the toast.
    let removeError: unknown
    const deleted = await deleteFolderWorkspaceUnlessUnsaved(
      useAppStore.getState,
      home.id,
      bot.hostId,
      {
        remove: () =>
          deleteBot(bot).then(
            () => true,
            (error: unknown) => {
              removeError = error
              throw error
            }
          )
      }
    )
    if (deleted === false) {
      toast.error(botErrorMessage(removeError))
    }
    return deleted === true
  } catch (error) {
    toast.error(botErrorMessage(error))
    return false
  }
}

/** Asks, then deletes; resolves true once the bot is gone. The folder stays on disk. */
export function useDeleteBot(bot: Bot): () => Promise<boolean> {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  return async () => {
    const home = selectFolderWorkspaceOnHost(
      useAppStore.getState(),
      bot.folderWorkspaceId,
      bot.hostId
    )
    const confirmed = await confirm({
      title: t('bots.row.deleteTitle', 'Delete {{name}}?', { name: bot.name }),
      description: t(
        'bots.row.deleteDescription',
        'Its folder stays at {{path}}, with its soul and memory.',
        { path: home?.folderPath ?? botFolderDisplay(bot.folder) }
      ),
      confirmLabel: t('bots.row.deleteConfirm', 'Delete bot'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return false
    }
    return deleteConfirmedBot(bot)
  }
}

export function useRemoveBotFromThisComputer(bot: Bot): () => Promise<void> {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const host = useBotHostLabel(bot.hostId)
  return async () => {
    // The same row can survive a reconnect followed by another disconnection.
    const generation = botHostGeneration(bot.hostId)
    const confirmed = await confirm({
      title: t('bots.row.removeLocalTitle', 'Remove {{name}} from this computer?', {
        name: bot.name
      }),
      description: t(
        'bots.row.removeLocalDescription',
        'The bot and its files will stay on {{host}}. The bot will reappear when you reconnect.',
        { host: host || bot.hostId }
      ),
      confirmLabel: t('bots.row.removeLocal', 'Remove from this computer')
    })
    if (!confirmed) {
      return
    }
    const result =
      generation === botHostGeneration(bot.hostId) ? removeBotFromThisComputer(bot) : 'changed'
    if (result === 'unsaved') {
      toast.error(
        t(
          'bots.row.removeLocalUnsaved',
          'Could not save the bot list on this computer. Nothing was removed. Please try again.'
        )
      )
    } else if (result === 'changed') {
      toast.info(
        t('bots.row.removeLocalChanged', 'The connection or bot list changed. Nothing was removed.')
      )
    }
  }
}
