import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  getPreferredPairingOffer,
  getRuntimeSshAccess,
  isRepairableWithAccessLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  encodePairingOffer,
  parsePairingCode
} from '../../../shared/remote-runtime/pairing/pairing'
import { sameHostKeyB64 } from '../../../shared/remote-runtime/host-catalog/runtime-environment-host-key-match'
import {
  addEnvironmentFromPairingCode,
  listEnvironments,
  removeEnvironment,
  updateEnvironmentFromPairingCode
} from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { RuntimeEnvironmentStoreError } from '../../../shared/remote-runtime/host-store/runtime-environment-store-records'
import type { TeamDirectoryMember, TeamHostSyncResult } from '../../../shared/team-directory'
import {
  teamHostName,
  teamHostLabelTarget,
  planTeamHostRefresh,
  selectTeamHostOffer,
  type TeamSavedHost
} from '../../../shared/team-host-refresh'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'

export type TeamHostSyncDeps = {
  userDataPath: string
  preserveOtherHosts?: boolean
  incomplete?: boolean
  refreshAddresses?: boolean
  isCurrentBinding?: () => boolean
  /** Keeps a freshly saved host disconnected until the user connects it. */
  holdDisconnected: (environmentId: string) => void
  invalidateTransport: (environmentId: string) => Promise<void> | void
  removeStaleHost: (environmentId: string, expectedPairingRevision: number) => Promise<boolean>
}

const MANAGED_FILE = 'workbench-team-hosts.json'
const pendingSyncs = new Map<string, Promise<TeamHostSyncResult>>()

type ManagedHost = { environmentId: string; memberId: string | null }

function readManagedHosts(userDataPath: string): ManagedHost[] {
  try {
    const parsed = JSON.parse(readFileSync(join(userDataPath, MANAGED_FILE), 'utf8')) as {
      environmentIds?: unknown
      hosts?: unknown
    }
    if (Array.isArray(parsed.hosts)) {
      return parsed.hosts.flatMap((entry) => {
        if (!entry || typeof entry !== 'object') {
          return []
        }
        const environmentId = (entry as { environmentId?: unknown }).environmentId
        const memberId = (entry as { memberId?: unknown }).memberId
        if (typeof environmentId !== 'string') {
          return []
        }
        return [{ environmentId, memberId: typeof memberId === 'string' ? memberId : null }]
      })
    }
    // Older syncs recorded only environment ids. Those hosts are still team-managed.
    return Array.isArray(parsed.environmentIds)
      ? parsed.environmentIds
          .filter((id): id is string => typeof id === 'string')
          .map((environmentId) => ({ environmentId, memberId: null }))
      : []
  } catch (error) {
    // A missing file means nothing was synced yet. An unreadable one must stop the sync, otherwise
    // the next write would drop the ids of hosts already saved.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }
}

function writeManagedHosts(userDataPath: string, hosts: readonly ManagedHost[]): Promise<void> {
  return writePluginFileAtomically(
    join(userDataPath, MANAGED_FILE),
    JSON.stringify({
      hosts: hosts.map((host) => ({
        environmentId: host.environmentId,
        ...(host.memberId ? { memberId: host.memberId } : {})
      }))
    }),
    { mode: 0o600 }
  )
}

function rememberManagedHost(
  hosts: readonly ManagedHost[],
  environmentId: string,
  memberId: string
): ManagedHost[] {
  return [
    ...hosts.filter((host) => host.environmentId !== environmentId),
    { environmentId, memberId }
  ]
}

function isNameTaken(error: unknown): boolean {
  return (
    error instanceof RuntimeEnvironmentStoreError && error.pairingFailure?.errorCode === 'nameTaken'
  )
}

export function syncTeamHosts(
  hosts: TeamDirectoryMember[],
  currentMemberId: string | null,
  deps: TeamHostSyncDeps
): Promise<TeamHostSyncResult> {
  const { userDataPath } = deps
  const previous = pendingSyncs.get(userDataPath)
  const run = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() =>
    syncTeamHostsOnce(hosts, currentMemberId, deps)
  )
  pendingSyncs.set(userDataPath, run)
  const clear = () => {
    if (pendingSyncs.get(userDataPath) === run) {
      pendingSyncs.delete(userDataPath)
    }
  }
  void run.then(clear, clear)
  return run
}

function savedHosts(
  environments: Awaited<ReturnType<typeof listEnvironments>>,
  managed: readonly ManagedHost[],
  refreshAddresses: boolean
): TeamSavedHost[] {
  return environments.map((environment) => {
    const record = managed.find((host) => host.environmentId === environment.id)
    const endpoint =
      environment.endpoints.find((item) => item.id === environment.preferredEndpointId) ??
      environment.endpoints[0]
    return {
      id: environment.id,
      name: environment.name,
      canRefreshAddress:
        refreshAddresses &&
        isRepairableWithAccessLink(environment) &&
        !getRuntimeSshAccess(environment) &&
        !environment.connectionDependency,
      managed: record !== undefined,
      memberId: record?.memberId ?? null,
      endpoint: endpoint?.endpoint,
      deviceToken: endpoint?.deviceToken,
      publicKeys: environment.endpoints.map((item) => item.publicKeyB64),
      accessMode: environment.accessMode
    }
  })
}

async function syncTeamHostsOnce(
  hosts: TeamDirectoryMember[],
  currentMemberId: string | null,
  deps: TeamHostSyncDeps
): Promise<TeamHostSyncResult> {
  let managed = readManagedHosts(deps.userDataPath)
  const result: TeamHostSyncResult = { added: 0, updated: 0, failed: 0 }
  const fail = (
    name: string,
    reason: NonNullable<TeamHostSyncResult['failures']>[number]['reason']
  ) => {
    result.failed += 1
    result.failures ??= []
    result.failures.push({ name, reason })
  }
  const offers = hosts.flatMap((host) => {
    const pairingCode = host.orca_endpoint
    const offer = pairingCode ? parsePairingCode(pairingCode) : null
    if (
      !pairingCode ||
      !offer ||
      offer.relay ||
      offer.scope === 'mobile' ||
      (offer.teamBinding &&
        (offer.teamBinding.memberId.toLowerCase() !== host.member_id.toLowerCase() ||
          !offer.teamBinding.teamGroupId.trim()))
    ) {
      return []
    }
    return [{ host, pairingCode, offer }]
  })
  const groups: (typeof offers)[] = []
  for (const candidate of offers) {
    const group = groups.find(
      ([first]) =>
        first &&
        first.host.member_id.toLowerCase() === candidate.host.member_id.toLowerCase() &&
        sameHostKeyB64(first.offer.publicKeyB64, candidate.offer.publicKeyB64)
    )
    if (group) {
      group.push(candidate)
    } else {
      groups.push([candidate])
    }
  }
  for (const group of groups) {
    if (deps.isCurrentBinding?.() === false) {
      break
    }
    const first = group[0]
    if (!first || first.host.member_id.toLowerCase() === currentMemberId?.toLowerCase()) {
      continue
    }
    const name = first.host.name ?? first.host.member_id
    try {
      const listed = await listEnvironments(deps.userDataPath)
      if (deps.isCurrentBinding?.() === false) {
        break
      }
      const saved = savedHosts(listed, managed, deps.refreshAddresses === true)
      const selected = selectTeamHostOffer(group, saved, !!deps.incomplete)
      if (selected === 'skip') {
        continue
      }
      if (selected === 'conflict') {
        fail(name, 'conflict')
        continue
      }
      const { host, offer, pairingCode } = selected
      const uniqueOwner = !offers.some(
        (other) =>
          other.host.member_id.toLowerCase() !== host.member_id.toLowerCase() &&
          sameHostKeyB64(other.offer.publicKeyB64, offer.publicKeyB64)
      )
      const plan = planTeamHostRefresh(host, offer, saved, uniqueOwner, deps.preserveOtherHosts)
      if (plan.action === 'conflict') {
        fail(name, 'conflict')
        continue
      }
      let environmentId = plan.environmentId
      if (plan.action === 'add') {
        const environment = await saveHost(deps, name, host, pairingCode)
        try {
          deps.holdDisconnected(environment.id)
          const next = rememberManagedHost(managed, environment.id, plan.memberId)
          await writeManagedHosts(deps.userDataPath, next)
          managed = next
        } catch (error) {
          await removeEnvironment(deps.userDataPath, environment.id, {
            expectedPairingRevision: environment.pairingRevision ?? environment.createdAt
          })
          throw error
        }
        environmentId = environment.id
        result.added += 1
      } else if ((plan.action === 'update' || plan.action === 'address') && environmentId) {
        const current = listed.find((environment) => environment.id === environmentId)
        if (!current) {
          continue
        }
        await updateEnvironmentFromPairingCode(deps.userDataPath, environmentId, {
          pairingCode:
            plan.action === 'address'
              ? encodePairingOffer({
                  ...getPreferredPairingOffer(current),
                  endpoint: offer.endpoint
                })
              : pairingCode,
          expectedPairingRevision: current.pairingRevision ?? current.createdAt,
          rejectDuplicateHostKey: true
        })
        result.updated += 1
        try {
          await deps.invalidateTransport(environmentId)
        } catch (error) {
          console.warn('[workbench-team-hosts] Failed to reactivate updated host transport:', error)
        }
      }
      const target = teamHostLabelTarget(
        host,
        offer,
        saved,
        uniqueOwner,
        environmentId,
        plan.action
      )
      if (target) {
        result.hostMembers ??= []
        result.hostMembers.push({
          environmentId: target,
          memberId: host.member_id,
          name: host.name
        })
      }
      if (!environmentId || plan.action === 'address') {
        continue
      }
      if (
        !managed.some(
          (entry) => entry.environmentId === environmentId && entry.memberId === plan.memberId
        )
      ) {
        const next = rememberManagedHost(managed, environmentId, plan.memberId)
        await writeManagedHosts(deps.userDataPath, next)
        managed = next
      }
      const removed = new Set<string>()
      let staleHostPreserved = false
      for (const staleId of plan.removeEnvironmentIds) {
        if (deps.isCurrentBinding?.() === false) {
          break
        }
        const stale = listed.find((environment) => environment.id === staleId)
        if (
          stale &&
          (await deps.removeStaleHost(staleId, stale.pairingRevision ?? stale.createdAt))
        ) {
          removed.add(staleId)
        } else {
          staleHostPreserved = true
        }
      }
      if (removed.size > 0) {
        const next = managed.filter(({ environmentId: id }) => !removed.has(id))
        await writeManagedHosts(deps.userDataPath, next)
        managed = next
        if (plan.action === 'skip') {
          result.updated += 1
        }
      }
      if (staleHostPreserved) {
        fail(name, 'preserved')
      }
    } catch {
      fail(name, 'save')
    }
  }
  return result
}

async function saveHost(
  deps: TeamHostSyncDeps,
  name: string,
  host: TeamDirectoryMember,
  pairingCode: string
): ReturnType<typeof addEnvironmentFromPairingCode> {
  for (let attempt = 0; ; attempt += 1) {
    const candidate = teamHostName(name, host.member_id, attempt)
    try {
      return await addEnvironmentFromPairingCode(deps.userDataPath, {
        name: candidate,
        pairingCode,
        reconnectOnLaunch: false
      })
    } catch (error) {
      if (!isNameTaken(error)) {
        throw error
      }
    }
  }
}
