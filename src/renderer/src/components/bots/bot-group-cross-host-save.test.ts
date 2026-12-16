import { describe, expect, it } from 'vitest'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  buildCrossHostPerspective,
  type BotGroupPeersSnapshot
} from '../../../../shared/bots/bot-group-cross-host'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  botCrossHostUnavailabilityReason,
  buildOwnerRemoteRoster,
  mappedGroupMemberKeys,
  withMappedUnlistedMembers
} from '@/workbench/bots/bot-group-cross-host-save'

function makeBot(id: string, name: string, hostId: ExecutionHostId): Bot {
  return stampBotHost(hostId, {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `chat-${id}`,
    createdAt: 1,
    updatedAt: 1
  })
}

const HOST_A_PEERS: BotGroupPeersSnapshot = {
  self: { runtimeId: 'rt-a', peerFingerprint: 'fp-a', machineName: 'Host-Alpha' },
  peers: [
    {
      environmentId: 'env-b-on-a',
      name: 'Host-Beta',
      runtimeId: 'rt-b',
      peerFingerprints: ['fp-b']
    },
    {
      environmentId: 'env-c-on-a',
      name: 'Host-Charlie',
      runtimeId: 'rt-c',
      peerFingerprints: ['fp-c']
    },
    {
      environmentId: 'env-x-on-a',
      name: 'Host-OnlyOnA',
      runtimeId: 'rt-x',
      peerFingerprints: ['fp-x']
    }
  ]
}

const HOST_B_PEERS: BotGroupPeersSnapshot = {
  self: { runtimeId: 'rt-b', peerFingerprint: 'fp-b', machineName: 'Host-Beta' },
  peers: [
    {
      environmentId: 'env-a-on-b',
      name: 'Host-Alpha',
      runtimeId: 'rt-a',
      peerFingerprints: ['fp-a']
    },
    {
      environmentId: 'env-c-on-b',
      name: 'Host-Charlie',
      runtimeId: 'rt-c',
      peerFingerprints: ['fp-c']
    },
    {
      environmentId: 'env-d-on-b',
      name: 'Host-OnlyOnB',
      runtimeId: 'rt-d',
      peerFingerprints: ['fp-d']
    }
  ]
}

describe('bot-group-cross-host-save', () => {
  const groupHostId = 'runtime:env-a-on-b' as ExecutionHostId
  const perspective = buildCrossHostPerspective({
    groupHostId,
    viewerPeers: HOST_B_PEERS,
    ownerPeers: HOST_A_PEERS
  })

  const group: BotGroup = {
    id: 'grp-1',
    name: 'Cross Host Crew',
    hostId: groupHostId as 'local',
    revision: 3,
    folder: 'group-cross',
    folderWorkspaceId: 'fw-group',
    createdAt: 1,
    members: [
      { botId: 'a-bot-1', sessionId: 'sess-a-1' },
      { botId: 'a-bot-2', sessionId: 'sess-a-2' }
    ],
    remoteMembers: [
      {
        environmentId: 'env-b-on-a',
        botId: 'b-bot-3',
        chatSessionId: 'chat-b-bot-3',
        name: 'B.Bot3',
        avatar: null,
        agent: 'claude',
        computer: 'Host-Beta',
        joinedAfter: 0
      },
      {
        environmentId: 'env-x-on-a',
        botId: 'x-bot-1',
        chatSessionId: 'chat-x-bot-1',
        name: 'X.Bot1',
        avatar: null,
        agent: 'codex',
        computer: 'Host-OnlyOnA',
        joinedAfter: 0
      }
    ],
    replyMode: { kind: 'all' }
  }

  const aBot1 = makeBot('a-bot-1', 'A.Bot1', groupHostId)
  const aBot2 = makeBot('a-bot-2', 'A.Bot2', groupHostId)
  const bBot3 = makeBot('b-bot-3', 'B.Bot3', LOCAL_EXECUTION_HOST_ID)
  const bBot5 = makeBot('b-bot-5', 'B.Bot5', LOCAL_EXECUTION_HOST_ID)
  const cBot1 = makeBot('c-bot-1', 'C.Bot1', 'runtime:env-c-on-b' as ExecutionHostId)
  const dBot1 = makeBot('d-bot-1', 'D.Bot1', 'runtime:env-d-on-b' as ExecutionHostId)
  const catalogBots = [aBot1, aBot2, bBot3, bBot5, cBot1, dBot1]

  it('accurately maps owner-local, viewer-local, and unlisted remote member keys on Host B', () => {
    const keys = mappedGroupMemberKeys(group, perspective)
    expect(keys).toEqual([
      botRefKey(aBot1),
      botRefKey(aBot2),
      botRefKey(bBot3),
      botRefKey({ hostId: 'owner-remote:env-x-on-a' as ExecutionHostId, id: 'x-bot-1' })
    ])

    const allBots = withMappedUnlistedMembers(catalogBots, group, perspective)
    expect(
      allBots.some((b) => b.id === 'x-bot-1' && String(b.hostId) === 'owner-remote:env-x-on-a')
    ).toBe(true)
    expect(allBots.filter((b) => b.id === 'b-bot-3')).toHaveLength(1)
  })

  it('allows A/B/C bots and explicitly blocks Host D (unpaired with owner Host A)', () => {
    const check = (bot: Bot) =>
      botCrossHostUnavailabilityReason({
        bot,
        group,
        canMix: true,
        pickHost: groupHostId,
        perspective
      })

    expect(check(aBot1)).toBeNull()
    expect(check(bBot5)).toBeNull()
    expect(check(cBot1)).toBeNull()
    expect(check(dBot1)).toBe('owner-missing-peer')
  })

  it('translates viewer-side picked bots into owner-host remoteBots payload accurately', () => {
    const allBots = withMappedUnlistedMembers(catalogBots, group, perspective)
    const order = [
      botRefKey(aBot1),
      botRefKey(bBot3),
      botRefKey(bBot5),
      botRefKey(cBot1),
      botRefKey({ hostId: 'owner-remote:env-x-on-a' as ExecutionHostId, id: 'x-bot-1' })
    ]

    const remoteBots = buildOwnerRemoteRoster({ order, allBots, group, perspective })
    expect(remoteBots.map((m) => ({ env: m.environmentId, botId: m.botId }))).toEqual([
      { env: 'env-b-on-a', botId: 'b-bot-3' },
      { env: 'env-b-on-a', botId: 'b-bot-5' },
      { env: 'env-c-on-a', botId: 'c-bot-1' },
      { env: 'env-x-on-a', botId: 'x-bot-1' }
    ])
  })
})
