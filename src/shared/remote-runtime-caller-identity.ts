// Names and member IDs are self-declared labels. A shared link and these labels
// cannot authenticate a project grant. Bind it to the per-host credential too.
export type RemoteRuntimeCallerIdentity = {
  memberId: string
  name: string
  avatar?: string
  projectDeviceToken?: string
}

const MAX_ID_CHARS = 256
const MAX_NAME_CHARS = 256
const MAX_AVATAR_CHARS = 4096

let currentIdentity: RemoteRuntimeCallerIdentity | null = null

export function setRemoteRuntimeCallerIdentity(identity: RemoteRuntimeCallerIdentity | null): void {
  currentIdentity = identity
}

export function getRemoteRuntimeCallerIdentity(): RemoteRuntimeCallerIdentity | null {
  return currentIdentity
}

/** Frame fields to spread into an e2ee_auth payload; empty until the user's team identity is known. */
let tokenForHost: ((host: string) => string) | undefined
export function setProjectTokenProvider(provider: (host: string) => string): void {
  tokenForHost = provider
}

export function remoteRuntimeAuthCallerFields(host?: string): {
  callerIdentity?: RemoteRuntimeCallerIdentity
} {
  return currentIdentity
    ? {
        callerIdentity:
          host && tokenForHost
            ? { ...currentIdentity, projectDeviceToken: tokenForHost(host) }
            : currentIdentity
      }
    : {}
}

export function parseRemoteRuntimeCallerIdentity(
  value: unknown
): RemoteRuntimeCallerIdentity | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const { memberId, name, avatar, projectDeviceToken } = value as Record<string, unknown>
  if (
    typeof memberId !== 'string' ||
    memberId.length === 0 ||
    memberId.length > MAX_ID_CHARS ||
    typeof name !== 'string' ||
    name.length === 0 ||
    name.length > MAX_NAME_CHARS
  ) {
    return null
  }
  return {
    memberId,
    ...(typeof projectDeviceToken === 'string' && /^[a-f0-9]{64}$/.test(projectDeviceToken)
      ? { projectDeviceToken }
      : {}),
    name,
    ...(typeof avatar === 'string' && avatar.length > 0 && avatar.length <= MAX_AVATAR_CHARS
      ? { avatar }
      : {})
  }
}
