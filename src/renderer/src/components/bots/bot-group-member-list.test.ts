import { describe, expect, it } from 'vitest'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import {
  pickFreshBotGroup,
  resolveBotGroupMemberEntries
} from '@/workbench/bots/bot-group-member-list'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

function makeBot(id: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id,
    name: `Bot ${id}`,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `ws-${id}`,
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
    updatedAt: 1,
    ...overrides
  }
}

function makeGroup(memberIds: string[], overrides: Partial<BotGroup> = {}): BotGroup {
  return {
    id: 'group-1',
    name: 'Team Room',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'group-1',
    folderWorkspaceId: 'ws-group-1',
    members: memberIds.map((botId) => ({ botId, sessionId: `sess-${botId}` })),
    replyMode: { kind: 'mentions' },
    revision: 1,
    createdAt: 1,
    ...overrides
  }
}

describe('bot-group-member-list', () => {
  it('lists all group members beyond the +N collapse threshold without mixing non-member bots', () => {
    const bots = [
      makeBot('b1', { name: 'Alpha Bot', agent: 'claude' }),
      makeBot('b2', { name: 'Beta Bot', agent: 'codex' }),
      makeBot('b3', { name: 'Gamma Bot', agent: 'claude' }),
      makeBot('b4', { name: 'Delta Bot', agent: 'codex' }),
      makeBot('b5', { name: 'Epsilon Bot', agent: 'antigravity' }),
      makeBot('outsider-1', { name: 'Outside Bot 1' }),
      makeBot('outsider-2', { name: 'Outside Bot 2' })
    ]
    const group = makeGroup(['b1', 'b2', 'b3', 'b4', 'b5'])

    const entries = resolveBotGroupMemberEntries({
      group,
      bots,
      liveHostIds: [LOCAL_EXECUTION_HOST_ID]
    })

    expect(entries.map((entry) => entry.botId)).toEqual(['b1', 'b2', 'b3', 'b4', 'b5'])
    expect(entries.some((entry) => entry.botId.startsWith('outsider'))).toBe(false)
  })

  it('derives working, paused, ready statuses, default responder, and purpose metadata', () => {
    const bots = [
      makeBot('b1', { name: 'Reviewer', agent: 'claude' }),
      makeBot('b2', { name: 'Paused Helper', agent: 'codex', paused: true }),
      makeBot('b3', { name: 'Idle Planner', agent: 'claude' })
    ]
    const group = makeGroup(['b1', 'b2', 'b3'], {
      replyMode: { kind: 'bot', botId: 'b1' }
    })

    const entries = resolveBotGroupMemberEntries({
      group,
      bots,
      liveHostIds: [LOCAL_EXECUTION_HOST_ID],
      workingSessionIds: new Set(['sess-b1']),
      purposes: new Map([[botRefKey({ hostId: LOCAL_EXECUTION_HOST_ID, id: 'b1' }), 'Code review']])
    })

    expect(entries.map((e) => [e.botId, e.status, e.isDefaultResponder, e.purpose])).toEqual([
      ['b1', 'working', true, 'Code review'],
      ['b2', 'paused', false, null],
      ['b3', 'ready', false, null]
    ])
  })

  it('preserves offline unlisted remote members and labels online remote hosts', () => {
    const remoteHostOnline = 'runtime:env-online' as const
    const bots = [
      makeBot('local-1', { name: 'Local Bot' }),
      stampBotHost(
        remoteHostOnline,
        makeBot('remote-on', { name: 'Peer Bot Online', agent: 'codex' })
      )
    ]
    const group = makeGroup(['local-1'], {
      remoteMembers: [
        {
          environmentId: 'env-online',
          botId: 'remote-on',
          chatSessionId: 'chat-remote-on',
          name: 'Peer Bot Online',
          avatar: null,
          agent: 'codex',
          computer: 'dev-peer-a',
          joinedAfter: 0
        },
        {
          environmentId: 'env-offline',
          botId: 'remote-off',
          chatSessionId: 'chat-remote-off',
          name: 'Peer Bot Offline',
          avatar: null,
          agent: 'claude',
          computer: 'dev-peer-b',
          joinedAfter: 0
        }
      ]
    })

    const entries = resolveBotGroupMemberEntries({
      group,
      bots,
      liveHostIds: [LOCAL_EXECUTION_HOST_ID, remoteHostOnline],
      hostLabels: new Map([[remoteHostOnline, 'Dev Peer A']])
    })

    expect(
      entries.map((e) => ({
        botId: e.botId,
        status: e.status,
        isRemote: e.isRemote,
        hostLabel: e.hostLabel,
        hasBot: e.bot !== null
      }))
    ).toEqual([
      { botId: 'local-1', status: 'ready', isRemote: false, hostLabel: null, hasBot: true },
      {
        botId: 'remote-on',
        status: 'ready',
        isRemote: true,
        hostLabel: 'Dev Peer A',
        hasBot: true
      },
      {
        botId: 'remote-off',
        status: 'offline',
        isRemote: true,
        hostLabel: 'dev-peer-b',
        hasBot: false
      }
    ])
  })

  it('picks the fresher group revision so member additions and removals reflect immediately', () => {
    const stale = makeGroup(['b1', 'b2'], { revision: 2 })
    const updated = makeGroup(['b1', 'b2', 'b3'], { revision: 3 })

    expect(pickFreshBotGroup(updated, stale)?.revision).toBe(3)
    expect(pickFreshBotGroup(stale, updated)?.revision).toBe(3)
    expect(pickFreshBotGroup(updated, undefined)?.revision).toBe(3)
    expect(pickFreshBotGroup(undefined, stale)?.revision).toBe(2)
  })
})
