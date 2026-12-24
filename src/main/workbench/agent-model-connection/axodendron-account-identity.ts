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
}): Promise<boolean> {
  if (!identity || blocked) {
    return false
  }
  const signal = AbortSignal.timeout(8000)
  const [w3, axodendron] = await Promise.all([
    readW3LinkSubject(w3Partition, signal),
    linkVerifiedIdentity?.id === identity.id
      ? linkVerifiedIdentity.subject
      : readW3LinkSubject(partition, signal)
  ])
  return (
    getActivePartition() === partition &&
    getGeneration() === generation &&
    !!w3 &&
    axodendron === identity.username &&
    w3 !== axodendron
  )
}
