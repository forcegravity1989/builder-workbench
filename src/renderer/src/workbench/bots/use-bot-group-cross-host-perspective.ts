import { useEffect, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import {
  buildCrossHostPerspective,
  type BotGroupPeersSnapshot,
  type CrossHostPerspective
} from '../../../../shared/bots/bot-group-cross-host'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

export type BotGroupCrossHostPerspectiveState = {
  loading: boolean
  perspective: CrossHostPerspective | null
  error: string | null
}

const perspectiveCache = new Map<ExecutionHostId, CrossHostPerspective>()

/**
 * Loads the bidirectional host-identity mapping between this desktop (viewer) and a remote
 * group's owner host (`group.hostId`). Returns null with zero RPCs for local groups.
 */
export function useBotGroupCrossHostPerspective(
  group: Pick<BotGroup, 'hostId'> | undefined,
  enabled = true
): BotGroupCrossHostPerspectiveState {
  const hostId = group?.hostId
  const needsRemote = enabled && hostId !== undefined && hostId !== LOCAL_EXECUTION_HOST_ID
  const cached = needsRemote && hostId ? (perspectiveCache.get(hostId) ?? null) : null
  const [state, setState] = useState<BotGroupCrossHostPerspectiveState>(() => ({
    loading: needsRemote && cached === null,
    perspective: cached,
    error: null
  }))

  useEffect(() => {
    if (!needsRemote || !hostId) {
      setState({ loading: false, perspective: null, error: null })
      return
    }
    let cancelled = false
    const existing = perspectiveCache.get(hostId) ?? null
    setState({ loading: existing === null, perspective: existing, error: null })

    void Promise.all([
      callBotRpc<BotGroupPeersSnapshot>({ hostId: LOCAL_EXECUTION_HOST_ID }, 'bots.groups.peers'),
      callBotRpc<BotGroupPeersSnapshot>({ hostId }, 'bots.groups.peers')
    ])
      .then(([viewerPeers, ownerPeers]) => {
        if (cancelled) {
          return
        }
        const perspective = buildCrossHostPerspective({
          groupHostId: hostId,
          viewerPeers,
          ownerPeers
        })
        perspectiveCache.set(hostId, perspective)
        setState({ loading: false, perspective, error: null })
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return
        }
        setState({
          loading: false,
          perspective: existing,
          error: error instanceof Error ? error.message : String(error)
        })
      })

    return () => {
      cancelled = true
    }
  }, [hostId, needsRemote])

  return state
}
