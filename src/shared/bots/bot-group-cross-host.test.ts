import { describe, expect, it } from 'vitest'
import { BotGroupCreate, BotGroupUpdate } from './bot-group-command-schemas'
import { reduceBotGroupTranscript } from './bot-group-transcript'
import {
  botGroupHasMembers,
  botGroupHomeAgent,
  botGroupInitialReplyMode,
  planBotGroupSaveTarget
} from './bot-group-cross-host'

const REMOTE_A = {
  environmentId: 'env-a',
  botId: 'bot-a',
  chatSessionId: 'chat-a',
  name: 'Alpha',
  avatar: null,
  agent: 'claude' as const
}

const REMOTE_B = {
  environmentId: 'env-b',
  botId: 'bot-b',
  chatSessionId: 'chat-b',
  name: 'Beta',
  avatar: null,
  agent: 'codex' as const
}

describe('bot-group-cross-host', () => {
  it('plans same-host, cross-host, and remote-to-local promotion targets', () => {
    expect(
      planBotGroupSaveTarget({
        pickedHostIds: ['runtime:env-a', 'runtime:env-a'],
        canMix: true
      })
    ).toEqual({
      action: 'create',
      targetHostId: 'runtime:env-a',
      includeRemoteBots: false,
      deletePreviousGroup: false
    })

    expect(
      planBotGroupSaveTarget({
        pickedHostIds: ['runtime:env-a', 'runtime:env-b'],
        canMix: true
      })
    ).toEqual({
      action: 'create',
      targetHostId: 'local',
      includeRemoteBots: true,
      deletePreviousGroup: false
    })

    expect(
      planBotGroupSaveTarget({
        group: { hostId: 'runtime:env-a' as 'local' },
        pickedHostIds: ['runtime:env-a', 'runtime:env-b'],
        canMix: true
      })
    ).toEqual({
      action: 'promote-to-local',
      targetHostId: 'local',
      includeRemoteBots: true,
      deletePreviousGroup: true
    })

    expect(
      planBotGroupSaveTarget({
        group: { hostId: 'runtime:env-a' as 'local' },
        pickedHostIds: ['runtime:env-a'],
        canMix: true
      })
    ).toEqual({
      action: 'update',
      targetHostId: 'runtime:env-a',
      includeRemoteBots: false,
      deletePreviousGroup: false
    })
  })

  it('validates zero-local cross-host create/update schemas and rejects empty or oversized rosters', () => {
    expect(
      BotGroupCreate.safeParse({
        name: 'Cross Host Crew',
        botIds: [],
        remoteBots: [REMOTE_A, REMOTE_B]
      }).success
    ).toBe(true)

    expect(
      BotGroupCreate.safeParse({
        name: 'Empty Crew',
        botIds: [],
        remoteBots: []
      }).success
    ).toBe(false)

    expect(
      BotGroupUpdate.safeParse({
        groupId: 'g-1',
        revision: 1,
        botIds: [],
        remoteBots: [REMOTE_A]
      }).success
    ).toBe(true)
  })

  it('derives membership presence, initial reply mode, and home agent for remote-only groups', () => {
    expect(botGroupHasMembers({ members: [], remoteMembers: [] })).toBe(false)
    expect(
      botGroupHasMembers({
        members: [],
        remoteMembers: [{ ...REMOTE_A, computer: 'Host A', joinedAfter: 0 }]
      })
    ).toBe(true)
    expect(botGroupInitialReplyMode([])).toEqual({ kind: 'all' })
    expect(botGroupInitialReplyMode([{ id: 'local-1' }])).toEqual({
      kind: 'bot',
      botId: 'local-1'
    })
    expect(botGroupHomeAgent([], [REMOTE_B])).toBe('codex')
  })

  it('does not regress settled remoteAsks when a late sent response arrives after a recent read', () => {
    const group = {
      id: 'g-1',
      name: 'Cross Host',
      hostId: 'local' as const,
      revision: 1,
      folder: 'group-cross-host',
      folderWorkspaceId: 'fw-1',
      createdAt: 1,
      members: [],
      remoteMembers: [{ ...REMOTE_A, computer: 'Host A', joinedAfter: 0 }],
      replyMode: { kind: 'all' as const }
    }
    const settledMsg = {
      id: 'm-1',
      groupId: 'g-1',
      sequence: 1,
      author: { kind: 'owner' as const },
      text: 'ping',
      createdAt: 1,
      turns: [],
      remoteAsks: [
        {
          ...REMOTE_A,
          computer: 'Host A',
          joinedAfter: 0,
          requestId: 'req-1',
          state: 'sent' as const
        }
      ]
    }
    const staleSendingMsg = {
      ...settledMsg,
      remoteAsks: [{ ...settledMsg.remoteAsks[0], state: 'sending' as const }]
    }
    const afterRecent = reduceBotGroupTranscript(null, {
      kind: 'recent',
      page: { group, messages: [settledMsg], hasEarlier: false }
    })
    const afterLateSent = reduceBotGroupTranscript(afterRecent, {
      kind: 'sent',
      message: staleSendingMsg
    })
    expect(afterLateSent?.messages[0].remoteAsks?.[0].state).toBe('sent')
  })
})
