import { useExecutionAccess } from '../use-execution-access'
import { useEffect, useMemo, useState } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  canDeleteBotGroup,
  planBotGroupSaveTarget
} from '../../../../shared/bots/bot-group-cross-host'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  botCrossHostUnavailabilityReason,
  mappedGroupMemberKeys,
  saveBotGroupMembers,
  withMappedUnlistedMembers,
  type SaveBotGroupMembersResult
} from './bot-group-cross-host-save'
import { useBotGroupCrossHostPerspective } from './use-bot-group-cross-host-perspective'

/**
 * Encapsulates Workbench cross-host bot group member editing state, bidirectional host perspective
 * mapping, owner-host bot presence validation, unpaired-host notices, in-place save, and owner-only
 * delete policy so `BotGroupMembersDialog` keeps minimal upstream intrusion.
 */
export function useBotGroupMembersCrossHost(listedBots: readonly Bot[], group?: BotGroup) {
  const t = useTranslate()
  const canMix = !isPairedWebClientWindow()
  const isRemoteOwnedGroup = group !== undefined && group.hostId !== LOCAL_EXECUTION_HOST_ID
  const { loading: perspectiveLoading, perspective } = useBotGroupCrossHostPerspective(
    group,
    canMix && isRemoteOwnedGroup
  )
  const canDelete = !group || canDeleteBotGroup(group)
  const deleteDisabledTitle = !canDelete
    ? t('bots.groups.ownerOnlyDelete', 'Only the computer that created this group can delete it.')
    : undefined

  const { denied } = useExecutionAccess()
  const allBots = useMemo(
    () =>
      (canMix ? withMappedUnlistedMembers(listedBots, group, perspective) : [...listedBots]).filter(
        (bot) => !denied.has(bot.hostId) || bot.teamVisibility === 'team'
      ),
    [denied, canMix, listedBots, group, perspective]
  )
  const savedKeys = useMemo(
    () => (group ? mappedGroupMemberKeys(group, perspective) : []),
    [group, perspective]
  )

  const [selected, setSelected] = useState<string[]>(savedKeys)
  const [editedSelection, setEditedSelection] = useState(false)
  useEffect(() => {
    if (!editedSelection) {
      setSelected(savedKeys)
    }
  }, [editedSelection, savedKeys])

  const toggleKey = (key: string): boolean => {
    const on = selected.includes(key)
    setEditedSelection(true)
    setSelected(on ? selected.filter((x) => x !== key) : [...selected, key])
    return !on
  }

  const isBotUnavailable = (bot: Bot, pickHost: ExecutionHostId | null): boolean =>
    botCrossHostUnavailabilityReason({ bot, group, canMix, pickHost, perspective }) !== null

  const unlistedHostLabel = (bot: Bot): string | undefined =>
    String(bot.hostId).startsWith('owner-remote:')
      ? group?.remoteMembers?.find((m) => `owner-remote:${m.environmentId}` === String(bot.hostId))
          ?.computer
      : undefined

  const unavailabilityNotice = (
    shownBots: readonly Bot[],
    pickHost: ExecutionHostId | null
  ): string | null => {
    if (perspectiveLoading) {
      return null
    }
    const reasons = new Set(
      shownBots
        .map((bot) =>
          botCrossHostUnavailabilityReason({ bot, group, canMix, pickHost, perspective })
        )
        .filter((reason) => reason !== null)
    )
    if (reasons.size === 0) {
      return null
    }
    if (reasons.has('owner-missing-viewer')) {
      return t(
        'bots.groups.ownerMissingViewer',
        '{{host}} is not paired with this computer yet, so bots on this computer cannot join.',
        { host: perspective?.ownerMachineName ?? '' }
      )
    }
    if (reasons.has('owner-missing-peer')) {
      return t(
        'bots.groups.ownerMissingPeer',
        'Only bots on computers paired with {{host}} can be added to this group.',
        { host: perspective?.ownerMachineName ?? '' }
      )
    }
    if (canMix && (!isRemoteOwnedGroup || perspective !== null)) {
      return t('bots.groups.pairedComputersOnly', 'Groups can add bots only from paired computers.')
    }
    return t('bots.groups.sameComputer', 'Bots in a group must be on the same computer.')
  }

  const missingOwnerBotText = (picked: readonly Bot[]): string | null => {
    const pickHosts = new Set(picked.map((bot) => bot.hostId))
    if (!group) {
      if (canMix && pickHosts.size > 1 && !pickHosts.has(LOCAL_EXECUTION_HOST_ID)) {
        return t('bots.groups.pickLocalBot', 'Pick a bot on this computer')
      }
      return null
    }
    if (picked.length > 0 && !pickHosts.has(group.hostId)) {
      if (group.hostId === LOCAL_EXECUTION_HOST_ID) {
        return t('bots.groups.needsLocalBot', 'This group needs at least one bot on this computer.')
      }
      return t('bots.groups.pickOwnerHostBot', 'Pick a bot on {{host}}', {
        host: perspective?.ownerMachineName ?? ''
      })
    }
    return null
  }

  const saveMembers = ({
    name,
    order,
    picked
  }: {
    name: string
    order: readonly string[]
    picked: readonly Bot[]
  }): Promise<SaveBotGroupMembersResult> => {
    const plan = planBotGroupSaveTarget({
      group,
      pickedHostIds: picked.map((bot) => bot.hostId),
      canMix
    })
    return saveBotGroupMembers({
      group,
      name,
      order,
      picked,
      allBots,
      plan,
      perspective
    })
  }

  return {
    allBots,
    savedKeys,
    selected,
    perspectiveLoading,
    canDelete,
    deleteDisabledTitle,
    toggleBot: (bot: Bot) => toggleKey(botRefKey(bot)),
    isBotUnavailable,
    unlistedHostLabel,
    unavailabilityNotice,
    missingOwnerBotText,
    saveMembers
  }
}
