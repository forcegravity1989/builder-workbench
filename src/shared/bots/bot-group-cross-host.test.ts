import { describe, expect, it } from 'vitest'
import { BotGroupCreate, BotGroupUpdate } from './bot-group-command-schemas'
import {
  botGroupHasMembers,
  botGroupHomeAgent,
  botGroupInitialReplyMode,
  buildCrossHostPerspective,
  canDeleteBotGroup,
  planBotGroupSaveTarget,
  type BotGroupPeersSnapshot
} from './bot-group-cross-host'
import { reduceBotGroupTranscript } from './bot-group-transcript'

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
  it('always updates existing groups in-place on owner host and restricts delete to owner host', () => {
    expect(
      planBotGroupSaveTarget({
        pickedHostIds: ['runtime:env-a', 'runtime:env-b'],
        canMix: true
      })
    ).toEqual({
      action: 'create',
      targetHostId: 'local',
      includeRemoteBots: true
    })

    expect(
      planBotGroupSaveTarget({
        group: { hostId: 'runtime:env-a' as 'local' },
        pickedHostIds: ['runtime:env-a', 'local'],
        canMix: true
      })
    ).toEqual({
      action: 'update',
      targetHostId: 'runtime:env-a',
      includeRemoteBots: true
    })

    expect(canDeleteBotGroup({ hostId: 'local' })).toBe(true)
    expect(canDeleteBotGroup({ hostId: 'runtime:env-a' as 'local' })).toBe(false)
  })

  it('maps bidirectional Host A <-> Host B perspectives and flags hosts unpaired with owner', () => {
    const hostAPeers: BotGroupPeersSnapshot = {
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
          name: 'Host-X-OnlyOnA',
          runtimeId: 'rt-x',
          peerFingerprints: ['fp-x']
        }
      ]
    }
    const hostBPeers: BotGroupPeersSnapshot = {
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
          name: 'Host-Delta-OnlyOnB',
          runtimeId: 'rt-d',
          peerFingerprints: ['fp-d']
        }
      ]
    }

    const perspective = buildCrossHostPerspective({
      groupHostId: 'runtime:env-a-on-b',
      viewerPeers: hostBPeers,
      ownerPeers: hostAPeers
    })

    // Host A's remoteMember for Host B maps to 'local' on Host B
    expect(perspective.ownerEnvToViewerHost('env-b-on-a')).toBe('local')
    // Host C paired with both maps cleanly across namespaces
    expect(perspective.ownerEnvToViewerHost('env-c-on-a')).toBe('runtime:env-c-on-b')
    // Host X paired only with Host A stays unlisted (null) on Host B
    expect(perspective.ownerEnvToViewerHost('env-x-on-a')).toBeNull()

    // Viewer-side selection routes back to Owner Host A's namespace
    expect(perspective.viewerHostToOwnerRoute('runtime:env-a-on-b')).toEqual({
      kind: 'owner-local'
    })
    expect(perspective.viewerHostToOwnerRoute('local')).toEqual({
      kind: 'owner-remote',
      ownerEnvironmentId: 'env-b-on-a'
    })
    expect(perspective.viewerHostToOwnerRoute('runtime:env-c-on-b')).toEqual({
      kind: 'owner-remote',
      ownerEnvironmentId: 'env-c-on-a'
    })
    // Host D is paired with Host B only, NOT Host A -> blocked with clear reason
    expect(perspective.viewerHostToOwnerRoute('runtime:env-d-on-b')).toEqual({
      kind: 'unpaired-with-owner',
      reason: 'owner-missing-peer'
    })

    // One-way pairing: Host A has NOT paired back to Host B
    const oneWayPerspective = buildCrossHostPerspective({
      groupHostId: 'runtime:env-a-on-b',
      viewerPeers: hostBPeers,
      ownerPeers: { ...hostAPeers, peers: [] }
    })
    expect(oneWayPerspective.viewerHostToOwnerRoute('local')).toEqual({
      kind: 'unpaired-with-owner',
      reason: 'owner-missing-viewer'
    })
  })

  it('validates zero-local cross-host create/update schemas and derives defaults', () => {
    expect(
      BotGroupCreate.safeParse({
        name: 'Cross Host Crew',
        botIds: [],
        remoteBots: [REMOTE_A, REMOTE_B]
      }).success
    ).toBe(true)
    expect(
      BotGroupCreate.safeParse({ name: 'Empty Crew', botIds: [], remoteBots: [] }).success
    ).toBe(false)
    expect(
      BotGroupUpdate.safeParse({
        groupId: 'g-1',
        revision: 1,
        botIds: [],
        remoteBots: [REMOTE_A]
      }).success
    ).toBe(true)
    expect(botGroupHasMembers({ members: [], remoteMembers: [] })).toBe(false)
    expect(botGroupInitialReplyMode([])).toEqual({ kind: 'all' })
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
    const afterRecent = reduceBotGroupTranscript(null, {
      kind: 'recent',
      page: { group, messages: [settledMsg], hasEarlier: false }
    })
    const afterLateSent = reduceBotGroupTranscript(afterRecent, {
      kind: 'sent',
      message: {
        ...settledMsg,
        remoteAsks: [{ ...settledMsg.remoteAsks[0], state: 'sending' as const }]
      }
    })
    expect(afterLateSent?.messages[0].remoteAsks?.[0].state).toBe('sent')
  })
})
