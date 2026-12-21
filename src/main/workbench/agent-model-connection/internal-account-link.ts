import { session } from 'electron'
import type { InternalAccountLinkStatus } from '../../../shared/workbench/internal-account-link'
import { prepareW3AccountLink } from '../../ipc/w3-account-ipc'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import type { createAxodendronAccount } from './axodendron-account'

export function createInternalAccountLink(
  axodendron: ReturnType<typeof createAxodendronAccount>,
  broadcast: (status: InternalAccountLinkStatus) => void
) {
  const activeProfile = () => ensureActiveOrcaProfile().profile.id
  let owner: string | undefined
  let last: InternalAccountLinkStatus = 'idle'
  let attempt: AbortController | undefined

  function refreshOwner(): string {
    const current = activeProfile()
    if (current !== owner) {
      owner = current
      attempt?.abort()
      publish('idle')
    }
    return current
  }

  function publish(status: InternalAccountLinkStatus): InternalAccountLinkStatus {
    if (last !== status) {
      last = status
      broadcast(status)
    }
    return status
  }

  function snapshot(): InternalAccountLinkStatus {
    refreshOwner()
    return last
  }

  function cancel(): void {
    refreshOwner()
    attempt?.abort()
  }

  async function start(): Promise<InternalAccountLinkStatus> {
    const profile = refreshOwner()
    if (attempt) {
      return last
    }
    const run = new AbortController()
    attempt = run
    const timer = setInterval(refreshOwner, 250)
    const isCurrent = () => profile === refreshOwner() && !run.signal.aborted
    const finish = (result: InternalAccountLinkStatus) =>
      profile === refreshOwner() ? publish(run.signal.aborted ? 'cancelled' : result) : 'idle'
    try {
      publish('w3')
      const jianmu = await axodendron.status()
      if (!isCurrent()) {
        return finish('cancelled')
      }
      if (jianmu.kind !== 'signed-in' && jianmu.kind !== 'signed-out') {
        return finish('jianmu-unconfirmed')
      }
      const w3 = await prepareW3AccountLink(run.signal)
      if (!isCurrent()) {
        return finish('cancelled')
      }
      if (w3.state === 'unavailable') {
        return finish('w3-unconfirmed')
      }
      if (w3.state !== 'signed-in') {
        return finish('w3-failed')
      }
      if (jianmu.kind === 'signed-in') {
        return finish('signed-in')
      }
      publish('jianmu')
      const result = await axodendron.signInWithW3(
        session.fromPartition(w3.sessionPartition),
        run.signal
      )
      if (result === 'unavailable') {
        return finish('jianmu-failed')
      }
      if (result === 'timeout') {
        return finish('jianmu-timeout')
      }
      return finish(result)
    } catch {
      return finish(last === 'w3' ? 'w3-failed' : 'jianmu-failed')
    } finally {
      clearInterval(timer)
      attempt = undefined
    }
  }

  return { snapshot, start, cancel }
}
