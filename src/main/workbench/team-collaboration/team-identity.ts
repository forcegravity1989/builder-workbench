import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  getRemoteRuntimeCallerIdentity,
  setProjectTokenProvider,
  parseRemoteRuntimeCallerIdentity,
  setRemoteRuntimeCallerIdentity,
  type RemoteRuntimeCallerIdentity
} from '../../../shared/remote-runtime-caller-identity'
import type { TeamDirectoryMember } from '../../../shared/team-directory'
import { resolveWelinkRoute } from '../reporting/report-submission'
import { resolveCurrentWelinkProfile } from './team-membership-client'

const IDENTITY_FILE = 'workbench-team-identity.json'

// A shared pairing link and a display name alone cannot authenticate a member.
function bindProjectDevice(data: string): void {
  setProjectTokenProvider((host) => {
    const file = join(data, 'project-device.key')
    if (!existsSync(file)) {
      writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 })
    }
    const key = readFileSync(file)
    if (key.length !== 32) {
      throw new Error('项目设备凭据不可用')
    }
    return createHmac('sha256', key).update(host).digest('hex')
  })
}

/** Restores the member identity saved by the last team directory read, before any host connects. */
export function loadTeamIdentity(userDataPath: string): void {
  bindProjectDevice(userDataPath)
  try {
    const parsed = JSON.parse(readFileSync(join(userDataPath, IDENTITY_FILE), 'utf8')) as unknown
    setRemoteRuntimeCallerIdentity(parseRemoteRuntimeCallerIdentity(parsed))
  } catch {
    // No saved identity yet; connections stay anonymous until the directory is read.
  }
}

/**
 * Who a link generated on this host is labelled with: the remembered team member, otherwise the
 * signed-in WeLink user. Null when neither is available, so the caller keeps its generic label.
 */
export async function resolveHostLinkIdentity(): Promise<{ name: string; avatar?: string } | null> {
  const remembered = getRemoteRuntimeCallerIdentity()
  if (remembered) {
    return { name: remembered.name, ...(remembered.avatar ? { avatar: remembered.avatar } : {}) }
  }
  try {
    const profile = await resolveCurrentWelinkProfile(await resolveWelinkRoute())
    return profile
      ? { name: profile.name, ...(profile.avatar ? { avatar: profile.avatar } : {}) }
      : null
  } catch {
    return null
  }
}

/**
 * Names this machine's member on every host connection, so hosts record who connected instead of
 * the owner of the shared link.
 */
export function rememberTeamIdentity(
  userDataPath: string,
  members: readonly TeamDirectoryMember[],
  currentMemberId: string | null
): void {
  if (!currentMemberId) {
    return
  }
  const member = members.find(
    (candidate) => candidate.member_id.toLowerCase() === currentMemberId.toLowerCase()
  )
  const identity: RemoteRuntimeCallerIdentity | null = parseRemoteRuntimeCallerIdentity({
    memberId: member?.member_id ?? currentMemberId,
    name: member?.name ?? currentMemberId,
    avatar: member?.avatar
  })
  if (!identity) {
    return
  }
  bindProjectDevice(userDataPath)
  setRemoteRuntimeCallerIdentity(identity)
  try {
    writeFileSync(join(userDataPath, IDENTITY_FILE), JSON.stringify(identity))
  } catch {
    // The in-memory identity is already set; failing to persist only delays it after a restart.
  }
}
