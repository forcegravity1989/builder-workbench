import type { Bot } from '../bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../execution-host/execution-host'
import type { BotGroup, BotGroupRemoteMember, BotGroupReplyMode } from './bot-group-schema'

export const BOT_GROUP_MAX_MEMBERS = 32

export type BotGroupHostIdentity = {
  runtimeId: string
  peerFingerprint: string | null
  machineName: string
}

export type BotGroupPairedPeer = {
  environmentId: string
  name: string
  runtimeId: string | null
  peerFingerprints: readonly string[]
}

export type BotGroupPeersSnapshot = {
  self: BotGroupHostIdentity
  peers: readonly BotGroupPairedPeer[]
}

export type ViewerHostRoute =
  | { kind: 'owner-local' }
  | { kind: 'owner-remote'; ownerEnvironmentId: string }
  | { kind: 'unpaired-with-owner'; reason: 'owner-missing-viewer' | 'owner-missing-peer' }
  | { kind: 'unsupported-host' }

export type CrossHostPerspective = {
  groupHostId: ExecutionHostId
  ownerMachineName: string
  /** Maps an `environmentId` stored in the owner host's `remoteMembers` to the viewer's hostId, or null if unlisted on viewer. */
  ownerEnvToViewerHost: (ownerEnvironmentId: string) => ExecutionHostId | null
  /** Maps a bot's `hostId` on the viewer to how the owner host routes it in `bots.groups.update`. */
  viewerHostToOwnerRoute: (viewerHostId: ExecutionHostId) => ViewerHostRoute
}

export type BotGroupSavePlan = {
  action: 'create' | 'update'
  targetHostId: ExecutionHostId
  includeRemoteBots: boolean
}

/** Only the creator/owner host (`group.hostId === 'local'`) may delete the entire group. */
export function canDeleteBotGroup(group: Pick<BotGroup, 'hostId'>): boolean {
  return group.hostId === LOCAL_EXECUTION_HOST_ID
}

/** Whether a room has at least one local or remote member. */
export function botGroupHasMembers(group: Pick<BotGroup, 'members' | 'remoteMembers'>): boolean {
  return group.members.length > 0 || (group.remoteMembers?.length ?? 0) > 0
}

/** Total local + remote members in a group roster. */
export function botGroupMemberCount(localCount: number, remoteCount: number): number {
  return localCount + remoteCount
}

/** Default reply mode for a newly created group: first local bot when present, else all bots. */
export function botGroupInitialReplyMode(localBots: readonly Pick<Bot, 'id'>[]): BotGroupReplyMode {
  return localBots[0] ? { kind: 'bot', botId: localBots[0].id } : { kind: 'all' }
}

/** Agent template for a group's hidden home folder when created with local and/or remote bots. */
export function botGroupHomeAgent(
  localBots: readonly Pick<Bot, 'agent'>[],
  remoteMembers: readonly Pick<BotGroupRemoteMember, 'agent'>[]
): Bot['agent'] {
  return localBots[0]?.agent ?? remoteMembers[0]?.agent ?? 'claude'
}

function identitiesMatch(
  a: { runtimeId: string | null; peerFingerprints: readonly string[] },
  b: { runtimeId: string | null; peerFingerprints: readonly string[] }
): boolean {
  if (a.peerFingerprints.length > 0 && b.peerFingerprints.length > 0) {
    const setB = new Set(b.peerFingerprints)
    if (a.peerFingerprints.some((fp) => setB.has(fp))) {
      return true
    }
  }
  return Boolean(a.runtimeId && b.runtimeId && a.runtimeId === b.runtimeId)
}

/**
 * Builds bidirectional host-perspective mapping between a viewer desktop (e.g. Host B)
 * and a remote group's owner host (e.g. Host A), using cryptographic peer fingerprints
 * with runtimeId fallback.
 */
export function buildCrossHostPerspective({
  groupHostId,
  viewerPeers,
  ownerPeers
}: {
  groupHostId: ExecutionHostId
  viewerPeers: BotGroupPeersSnapshot
  ownerPeers: BotGroupPeersSnapshot
}): CrossHostPerspective {
  const viewerSelfId = {
    runtimeId: viewerPeers.self.runtimeId,
    peerFingerprints: viewerPeers.self.peerFingerprint ? [viewerPeers.self.peerFingerprint] : []
  }

  const ownerEnvToViewer = new Map<string, ExecutionHostId>()
  const viewerHostToOwnerEnv = new Map<ExecutionHostId, string>()

  for (const ownerPeer of ownerPeers.peers) {
    if (identitiesMatch(ownerPeer, viewerSelfId)) {
      ownerEnvToViewer.set(ownerPeer.environmentId, LOCAL_EXECUTION_HOST_ID)
      viewerHostToOwnerEnv.set(LOCAL_EXECUTION_HOST_ID, ownerPeer.environmentId)
      continue
    }
    const matchingViewerPeer = viewerPeers.peers.find((vp) => identitiesMatch(ownerPeer, vp))
    if (matchingViewerPeer) {
      const viewerHostId = toRuntimeExecutionHostId(matchingViewerPeer.environmentId)
      ownerEnvToViewer.set(ownerPeer.environmentId, viewerHostId)
      viewerHostToOwnerEnv.set(viewerHostId, ownerPeer.environmentId)
    }
  }

  return {
    groupHostId,
    ownerMachineName: ownerPeers.self.machineName,
    ownerEnvToViewerHost: (ownerEnvironmentId) => ownerEnvToViewer.get(ownerEnvironmentId) ?? null,
    viewerHostToOwnerRoute: (viewerHostId) => {
      if (viewerHostId === groupHostId) {
        return { kind: 'owner-local' }
      }
      const parsed = parseRoutableExecutionHostId(viewerHostId)
      if (!parsed || (parsed.kind !== 'local' && parsed.kind !== 'runtime')) {
        return { kind: 'unsupported-host' }
      }
      const ownerEnvironmentId = viewerHostToOwnerEnv.get(viewerHostId)
      if (ownerEnvironmentId) {
        return { kind: 'owner-remote', ownerEnvironmentId }
      }
      return {
        kind: 'unpaired-with-owner',
        reason:
          viewerHostId === LOCAL_EXECUTION_HOST_ID ? 'owner-missing-viewer' : 'owner-missing-peer'
      }
    }
  }
}

/**
 * Plans create/update save target:
 * - Existing groups ALWAYS update in-place on their Owner Host (`group.hostId`), preserving
 *   groupId, message history, threads, and context.
 * - New single-host groups live on that host; new cross-host groups live on `local`.
 */
export function planBotGroupSaveTarget({
  group,
  pickedHostIds,
  canMix
}: {
  group?: Pick<BotGroup, 'hostId' | 'remoteMembers'>
  pickedHostIds: readonly ExecutionHostId[]
  canMix: boolean
}): BotGroupSavePlan {
  const uniqueHosts = new Set(pickedHostIds)
  if (!group) {
    if (canMix && uniqueHosts.size > 1) {
      return {
        action: 'create',
        targetHostId: LOCAL_EXECUTION_HOST_ID,
        includeRemoteBots: true
      }
    }
    return {
      action: 'create',
      targetHostId: pickedHostIds[0] ?? LOCAL_EXECUTION_HOST_ID,
      includeRemoteBots: false
    }
  }

  const spans =
    uniqueHosts.size > 1 ||
    (group.remoteMembers?.length ?? 0) > 0 ||
    (uniqueHosts.size === 1 && !uniqueHosts.has(group.hostId))
  return {
    action: 'update',
    targetHostId: group.hostId,
    includeRemoteBots: canMix && spans
  }
}
