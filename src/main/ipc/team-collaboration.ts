import {
  readTeamHostEnvironmentIds,
  teamHostGroup,
  requireTeamMembership
} from '../workbench/team-collaboration/team-host-environment-ids'
import { TEAM_DIRECTORY_MEMBER_NOT_MATCHED } from '../../shared/team-directory'
import { formatTeamHostDirectoryFailure } from '../../shared/team-host-refresh'
import { withSpan } from '../observability/tracer'
import { normalizeTeamName } from '../../shared/team-name'
import { sendDirectReview } from '../workbench/review-delivery'
import { BrowserWindow, app, ipcMain, session } from 'electron'
import {
  listEnvironments,
  removeEnvironment
} from '../../shared/remote-runtime/host-store/runtime-environment-store'
import type { Store } from '../persistence/loading-store/store'
import { retireRemovedRuntimeEnvironment } from './runtime-environments/catalog/runtime-environment-removal-cleanup'
import { runBeforeRuntimeEnvironmentRemoval } from './runtime-environments/catalog/runtime-environment-removal-hooks'
import { resolveWelinkRoute } from '../workbench/reporting/report-submission'
import { resolveFastWelinkRoute } from '../workbench/reporting/welink-cli-executable'
import type { WelinkRoute } from '../workbench/reporting/welink-onebox-client'
import {
  queryRecentGroupNames,
  resolveMemberName
} from '../workbench/team-collaboration/team-membership-client'
import {
  CSRF_COOKIE_NAME,
  ONEBOX_ENTRY_URL,
  ONEBOX_ORIGIN,
  listTeamGroupSpaces,
  resolveTeamGroupId,
  type OneboxGroupSpaceDeps
} from '../workbench/team-collaboration/onebox-group-space-client'
import {
  readTeamDirectory,
  writeTeamDirectory,
  type TeamDirectory
} from '../workbench/team-collaboration/team-directory-client'
import { syncTeamHosts } from '../workbench/team-collaboration/team-host-sync'
import {
  loadTeamIdentity,
  rememberTeamIdentity
} from '../workbench/team-collaboration/team-identity'
import { isTrustedBrowserRenderer } from './browser/browser-renderer-trust'
import { markRuntimeEnvironmentManuallyDisconnected } from './runtime-environments/connectivity/runtime-environment-manual-disconnect'
import { invalidateRuntimeEnvironmentTransport } from './runtime-environments/runtime-environments'
import { resolveSignedInW3Partition } from './w3-account-ipc'
import {
  NUMERIC_ID,
  requireNumericId as requireId,
  requireTeamDirectory as requireDirectory,
  readPreloadedTeamDirectories,
  requireText
} from './team-collaboration-validation'

/** How long the hidden warm-up page may take to seed the CSRF cookie. */
const ONEBOX_WARMUP_TIMEOUT_MS = 12_000
const ONEBOX_WARMUP_POLL_INTERVAL_MS = 250
/** If the SPA lands on OneBox with an unchanged CSRF cookie, allow brief settle before accepting. */
const ONEBOX_SAME_CSRF_SETTLE_MS = 1_500
/** Bound for each OneBox API round trip; a hung response must not wedge the IPC. */
const ONEBOX_REQUEST_TIMEOUT_MS = 15_000
const resolveTeamWelinkRoute = (): Promise<WelinkRoute> =>
  resolveFastWelinkRoute(resolveWelinkRoute)

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('onebox request timed out')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * Why a hidden window instead of session.fetch: the OneBox entry page is an
 * SPA shell whose JS performs the SSO handshake and seeds the CSRF cookie; a
 * plain fetch never runs that JS. Hardening mirrors the W3 login window.
 */
async function warmOneboxSession(
  partition: string,
  previousCsrf: string | null
): Promise<{
  finalUrl: string
  networkError?: boolean
}> {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: undefined,
      // Hidden windows throttle timers by default; the SPA handshake must run at full speed.
      backgroundThrottling: false,
      session: session.fromPartition(partition)
    }
  })
  // The warm-up is a background session bootstrap, not a browsing surface.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    // loadURL only settles on did-finish/did-fail-load; a host that accepts
    // the connection but never answers would hang it forever, so race a
    // bounded timeout and report it like any other unreachable network path.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('onebox warm-up timed out')),
        ONEBOX_WARMUP_TIMEOUT_MS
      )
      window.loadURL(ONEBOX_ENTRY_URL).then(
        () => {
          clearTimeout(timer)
          resolve()
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        }
      )
    })
    const deadline = Date.now() + ONEBOX_WARMUP_TIMEOUT_MS
    let sameCsrfSeenAt: number | null = null
    for (;;) {
      const cookies = await session
        .fromPartition(partition)
        .cookies.get({ name: CSRF_COOKIE_NAME, url: ONEBOX_ORIGIN })
      // A stale cookie can already be present before the SPA starts the SSO hop.
      const csrf = cookies[0]?.value
      const onOnebox = window.webContents.getURL().startsWith(`${ONEBOX_ORIGIN}/`)
      if (onOnebox && csrf) {
        if (csrf !== previousCsrf) {
          break
        }
        // OneBox SSO can refresh the session while keeping the same CSRF token value;
        // do not spin the full timeout once the page has settled on OneBox.
        if (sameCsrfSeenAt === null) {
          sameCsrfSeenAt = Date.now()
        } else if (Date.now() - sameCsrfSeenAt >= ONEBOX_SAME_CSRF_SETTLE_MS) {
          break
        }
      } else {
        sameCsrfSeenAt = null
      }
      if (Date.now() >= deadline) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, ONEBOX_WARMUP_POLL_INTERVAL_MS))
    }
    return { finalUrl: window.webContents.getURL() }
  } catch {
    return { finalUrl: '', networkError: true }
  } finally {
    window.destroy()
  }
}

// Why the W3 partition: OneBox accepts the passwordless SSO the user already
// configured there, so group discovery needs no second login and no credential
// of its own. The warm-up window mirrors the login window in w3-account-ipc.ts;
// the fetch/cookie pair mirrors its service wiring.
const oneboxDeps: OneboxGroupSpaceDeps = {
  resolvePartition: resolveSignedInW3Partition,
  warmSession: warmOneboxSession,
  fetch: async (partition, url, init) => {
    try {
      // Both the request and the body read are bounded: a server that accepts
      // the connection but never finishes answering must surface as
      // `unreachable`, not as a list that never stops loading.
      const response = await withTimeout(
        session.fromPartition(partition).fetch(url, init),
        ONEBOX_REQUEST_TIMEOUT_MS
      )
      const text = await withTimeout(response.text(), ONEBOX_REQUEST_TIMEOUT_MS)
      return { status: response.status, url: response.url, text: async () => text }
    } catch {
      return { status: 0, url: '', networkError: true, text: async () => '' }
    }
  },
  readCsrfCookie: async (partition, cookieName) => {
    try {
      const cookies = await session
        .fromPartition(partition)
        .cookies.get({ name: cookieName, url: ONEBOX_ORIGIN })
      return cookies[0]?.value ?? null
    } catch {
      return null
    }
  }
}

async function resolveMissingTeamGroupName(
  route: WelinkRoute,
  groupId: string,
  spaceId: string
): Promise<string | undefined> {
  try {
    const recentNames = await queryRecentGroupNames(route)
    const fromRecent = normalizeTeamName(recentNames.get(groupId), groupId)
    if (fromRecent) {
      return fromRecent
    }
  } catch {
    // Fall through to OneBox metadata lookup.
  }
  try {
    const resolved = await resolveTeamGroupId(oneboxDeps, spaceId)
    if (!resolved.ok || resolved.spaceId !== spaceId || resolved.groupId !== groupId) {
      return undefined
    }
    const fromResolve = normalizeTeamName(resolved.name, groupId)
    if (fromResolve) {
      return fromResolve
    }
    const listed = await listTeamGroupSpaces(oneboxDeps)
    if (!listed.ok) {
      return undefined
    }
    const matched = listed.spaces.find((option) => option.spaceId === spaceId)
    const fromList = normalizeTeamName(matched?.name, groupId)
    return fromList || undefined
  } catch {
    return undefined
  }
}

export function registerTeamCollaborationHandlers(store: Store): void {
  const userDataPath = app.getPath('userData')
  loadTeamIdentity(userDataPath)
  ipcMain.handle('teamCollaboration:sendReview', (event, args: unknown) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      throw new Error('仅支持从本机 Monica 发送评审')
    }
    return sendDirectReview(userDataPath, args)
  })
  let activeBinding: { groupId: string; spaceId: string; initializedByRead: boolean } | undefined
  let activeReadController: AbortController | null = null
  const resetActiveReadController = (): AbortSignal => {
    activeReadController?.abort()
    activeReadController = new AbortController()
    return activeReadController.signal
  }
  ipcMain.handle('teamCollaboration:resolveMemberName', (_event, memberId: unknown) =>
    resolveMemberName(requireText(memberId, 'memberId', 256), {
      resolveRoute: resolveTeamWelinkRoute,
      userDataPath
    })
  )
  ipcMain.handle(
    'teamCollaboration:readDirectory',
    async (
      _event,
      args: {
        groupId: string
        spaceId: string
        switching?: boolean
        refresh?: boolean
        skipMembersRefresh?: boolean
        preview?: boolean
        resolveName?: boolean
      }
    ) => {
      const groupId = requireId(args?.groupId, 'groupId')
      const spaceId = requireId(args?.spaceId, 'spaceId')
      const switching = args.switching === true
      const previousBinding = activeBinding
      const signal = switching ? resetActiveReadController() : activeReadController?.signal
      // Defer resolveWelinkRoute() until a cache miss so Disk SWR hits return in <5ms
      // without waiting on CLI preflight probes.
      const result = await readTeamDirectory({
        resolveRoute: resolveTeamWelinkRoute,
        groupId,
        spaceId,
        userDataPath,
        // An explicit bind/switch validates the signed-in member against the
        // directory and rewrites the process binding, so it must not be served
        // the shared snapshot that background reads reuse.
        fresh: switching,
        refresh: args.refresh === true,
        skipMembersRefresh: args.skipMembersRefresh === true,
        signal
      })
      if (args.preview === true) {
        requireTeamMembership(result)
        const groupName =
          args.resolveName === true
            ? await resolveMissingTeamGroupName(await resolveTeamWelinkRoute(), groupId, spaceId)
            : undefined
        return {
          ...result,
          ...(groupName ? { groupName } : {}),
          environmentIdsByMember: readTeamHostEnvironmentIds(
            result.directory.hosts,
            await listEnvironments(userDataPath)
          )
        }
      }
      const matchesActiveBinding =
        activeBinding?.groupId === groupId && activeBinding.spaceId === spaceId
      // The wall and the settings can both read the saved team before either
      // has initialized the process binding. An explicit switch still invalidates old reads.
      const sharesInitialization =
        !switching && !previousBinding && activeBinding?.initializedByRead && matchesActiveBinding
      if (activeBinding !== previousBinding && !sharesInitialization) {
        throw new Error('The team binding changed while reading the directory.')
      }
      if (
        switching &&
        !result.directory.hosts.some((host) => host.member_id === result.currentMemberId)
      ) {
        throw new Error(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
      }
      // Invalidate reads started before a successful change of binding.
      if (switching || !matchesActiveBinding) {
        activeBinding = { groupId, spaceId, initializedByRead: !switching && !previousBinding }
      }
      rememberTeamIdentity(userDataPath, result.directory.hosts, result.currentMemberId)
      const groupName =
        args.resolveName === true
          ? await resolveMissingTeamGroupName(await resolveWelinkRoute(), groupId, spaceId)
          : undefined
      return {
        ...result,
        ...(groupName ? { groupName } : {})
      }
    }
  )

  let hostRefreshGeneration = 0
  ipcMain.handle(
    'teamCollaboration:syncHosts',
    async (
      _event,
      args: {
        groupId: string
        spaceId: string
        refresh?: boolean
        automatic?: boolean
        additionalTeams?: { groupId: string; spaceId: string }[]
        missingNameGroupIds?: string[]
        preloadedDirectories?: {
          groupId: string
          spaceId: string
          directory: TeamDirectory
          currentMemberId: string | null
        }[]
      }
    ) =>
      withSpan('workbench.team.syncHosts', async () => {
        const groupId = requireId(args?.groupId, 'groupId')
        const spaceId = requireId(args?.spaceId, 'spaceId')
        const teams = [
          { groupId, spaceId },
          ...(args.additionalTeams ?? []).map((team) => ({
            groupId: requireId(team.groupId, 'groupId'),
            spaceId: requireId(team.spaceId, 'spaceId')
          }))
        ]
        const preloadedByKey = readPreloadedTeamDirectories(
          args.refresh === true ? undefined : args.preloadedDirectories
        )
        const multiTeam = teams.length > 1
        const fromMenu = args.automatic !== undefined
        const previousBinding = activeBinding
        const cancelled = { added: 0, updated: 0, failed: 0, cancelled: true } as const
        if (
          !multiTeam &&
          previousBinding &&
          (previousBinding.groupId !== groupId || previousBinding.spaceId !== spaceId)
        ) {
          return cancelled
        }
        const signal = activeReadController?.signal
        const generation = args.refresh ? ++hostRefreshGeneration : hostRefreshGeneration
        const isCurrent = () =>
          activeBinding === previousBinding &&
          generation === hostRefreshGeneration &&
          !signal?.aborted
        // Process teams one by one instead of bursting all teams into the gateway window
        // simultaneously, and stop early if the binding or refresh generation changes.
        const results: PromiseSettledResult<Awaited<ReturnType<typeof readTeamDirectory>>>[] = []
        for (const team of teams) {
          if (!isCurrent()) {
            return cancelled
          }
          const preloaded = preloadedByKey.get(`${team.groupId}|${team.spaceId}`)
          try {
            const value =
              preloaded ??
              (await readTeamDirectory({
                resolveRoute: resolveTeamWelinkRoute,
                ...team,
                userDataPath,
                refresh: args.refresh === true,
                forHostRefresh: args.refresh === true,
                signal
              }))
            requireTeamMembership(value)
            results.push({ status: 'fulfilled', value })
          } catch (reason) {
            results.push({ status: 'rejected', reason })
          }
        }
        if (!isCurrent()) {
          return cancelled
        }
        const primary = results[0]
        if (!multiTeam && !fromMenu && primary.status === 'rejected') {
          throw primary.reason
        }
        if (
          primary.status === 'fulfilled' &&
          (!previousBinding || previousBinding.groupId === groupId)
        ) {
          const { directory, currentMemberId } = primary.value
          rememberTeamIdentity(userDataPath, directory.hosts, currentMemberId)
        }
        const hosts = results.flatMap((result) =>
          result.status === 'fulfilled'
            ? result.value.directory.hosts.filter(
                ({ member_id }) =>
                  member_id.toLowerCase() !== result.value.currentMemberId?.toLowerCase()
              )
            : []
        )
        const failedDirectories = results.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : []
        )
        const directoryFailures = failedDirectories.map(formatTeamHostDirectoryFailure)
        const failedTeams = failedDirectories.length
        const synced = await withSpan('workbench.team.applyHosts', () =>
          syncTeamHosts(hosts, null, {
            userDataPath,
            preserveOtherHosts: multiTeam || failedTeams > 0,
            refreshAddresses: args.refresh === true && !args.automatic && failedTeams === 0,
            isCurrentBinding: isCurrent,
            holdDisconnected: markRuntimeEnvironmentManuallyDisconnected,
            invalidateTransport: invalidateRuntimeEnvironmentTransport,
            removeStaleHost: async (environmentId, expectedPairingRevision) => {
              if (store.getSettings().activeRuntimeEnvironmentId === environmentId) {
                return false
              }
              await runBeforeRuntimeEnvironmentRemoval(environmentId)
              if (
                !isCurrent() ||
                store.getSettings().activeRuntimeEnvironmentId === environmentId
              ) {
                return false
              }
              await removeEnvironment(userDataPath, environmentId, { expectedPairingRevision })
              await retireRemovedRuntimeEnvironment(
                environmentId,
                invalidateRuntimeEnvironmentTransport,
                store,
                userDataPath
              ).catch((error: unknown) => {
                console.warn(
                  '[workbench-team-hosts] Failed to retire removed host transport:',
                  error
                )
              })
              return true
            }
          })
        )
        if (!isCurrent()) {
          return cancelled
        }
        // Resolve each directory against the same post-sync list. A device can be
        // published in several groups even though sync saves it only once.
        const environments = await listEnvironments(userDataPath)
        const groups = results.map((result, index) =>
          teamHostGroup(teams[index], result, environments)
        )
        const missingNameSet = new Set(
          Array.isArray(args.missingNameGroupIds)
            ? args.missingNameGroupIds.filter(
                (id): id is string => typeof id === 'string' && NUMERIC_ID.test(id)
              )
            : []
        )
        const resolvedNames: Record<string, string> = {}
        if (missingNameSet.size > 0) {
          const route = await resolveTeamWelinkRoute()
          for (let index = 0; index < teams.length; index += 1) {
            const team = teams[index]
            if (!missingNameSet.has(team.groupId) || results[index]?.status !== 'fulfilled') {
              continue
            }
            const resolved = await resolveMissingTeamGroupName(route, team.groupId, team.spaceId)
            if (resolved) {
              resolvedNames[team.groupId] = resolved
            }
          }
        }
        if (!isCurrent()) {
          return cancelled
        }
        return {
          ...synced,
          groups,
          ...(failedTeams ? { failedTeams, directoryFailures } : {}),
          ...(Object.keys(resolvedNames).length > 0 ? { resolvedNames } : {})
        }
      })
  )

  ipcMain.handle(
    'teamCollaboration:writeDirectory',
    async (_event, directory: TeamDirectory, baseFileId?: string | null) => {
      const safeDirectory = requireDirectory(directory)
      return writeTeamDirectory({
        route: await resolveTeamWelinkRoute(),
        directory: safeDirectory,
        userDataPath,
        ...(typeof baseFileId === 'string' || baseFileId === null ? { baseFileId } : {})
      })
    }
  )

  // Why the trust gate: these two enumerate every group the signed-in W3
  // account can see, which is broader than the bound team the sibling handlers
  // already expose. Only the main app window may ask. A refused caller gets a
  // plain "no usable W3 session" failure rather than a partial list.
  ipcMain.handle('teamCollaboration:listGroupSpaces', async (event) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      return { ok: false, reason: 'w3-not-signed-in' } as const
    }
    return listTeamGroupSpaces(oneboxDeps)
  })

  ipcMain.handle(
    'teamCollaboration:resolveGroupSpace',
    async (event, args: { spaceId: string }) => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return { ok: false, reason: 'w3-not-signed-in' } as const
      }
      // Why no requireId throw here: this handler answers with a typed result, so
      // a malformed id is reported the same way as any other unusable space.
      return resolveTeamGroupId(oneboxDeps, typeof args?.spaceId === 'string' ? args.spaceId : '')
    }
  )
}
