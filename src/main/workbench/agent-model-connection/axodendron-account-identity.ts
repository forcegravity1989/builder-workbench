import type { Session } from 'electron'
import { readW3LinkSubject } from '../../w3-account/w3-account-link-subject'

type Identity = { id: string; username: string }
type VerifiedIdentity = { id: string; subject: string }

export async function hasConfirmedAxodendronIdentityConflict({
  partition,
  w3Partition,
  identity,
  linkVerifiedIdentity,
  blocked,
  generation,
  getActivePartition,
  getGeneration
}: {
  partition: Session
  w3Partition: Session
  identity?: Identity
  linkVerifiedIdentity?: VerifiedIdentity
  blocked: boolean
  generation: number
  getActivePartition: () => Session
  getGeneration: () => number
}): Promise<boolean | null> {
  if (!identity || blocked) {
    return null
  }
  const signal = AbortSignal.timeout(8000)
  // The persistent Jianmu partition can no longer authenticate to W3 after restart.
  // Compare the W3 subject with the account returned by Jianmu /api/auth/me,
  // as renewal does. A cached link, when present, must agree with both.
  let w3: string | undefined
  try {
    w3 = await readW3LinkSubject(w3Partition, signal)
  } catch {
    return null
  }
  const axodendron =
    linkVerifiedIdentity?.id === identity.id ? linkVerifiedIdentity.subject : identity.username
  return getActivePartition() === partition &&
    getGeneration() === generation &&
    !!w3 &&
    axodendron === identity.username
    ? w3 !== axodendron
    : null
}
