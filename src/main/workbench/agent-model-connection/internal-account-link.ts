import { setTimeout as scheduleTimeout } from 'node:timers'
import { session } from 'electron'
import type { InternalAccountLinkStatus } from '../../../shared/workbench/internal-account-link'
import { readW3StatusForAccountLink } from '../../ipc/w3-account-ipc'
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
    // Why: a profile switch must abort this attempt while it awaits, but the
    // profile store has no change event. Back off and stop with the attempt.
    let watchDelay = 250
    let profileWatch: ReturnType<typeof scheduleTimeout> | undefined
    const watchProfile = () => {
      if (run.signal.aborted || attempt !== run) {
        return
      }
      refreshOwner()
      if (run.signal.aborted) {
        return
      }
      watchDelay = Math.min(watchDelay * 2, 2_000)
      profileWatch = scheduleTimeout(watchProfile, watchDelay)
      profileWatch.unref()
    }
    profileWatch = scheduleTimeout(watchProfile, watchDelay)
    profileWatch.unref()
    const isCurrent = () => profile === refreshOwner() && !run.signal.aborted
    const finish = (result: InternalAccountLinkStatus) =>
      profile === refreshOwner()
        ? publish(
            run.signal.aborted && result !== 'axodendron-rollback-failed' ? 'cancelled' : result
          )
        : 'idle'
    try {
      publish('w3')
      const w3 = await readW3StatusForAccountLink()
      if (!isCurrent()) {
        return finish('cancelled')
      }
      if (w3.state === 'failed' && w3.reason === 'proxy-auth-failed') {
        return finish('proxy-auth-failed')
      }
      if (w3.state === 'unavailable') {
        return finish('w3-unconfirmed')
      }
      if (w3.state !== 'signed-in') {
        return finish('w3-failed')
      }
      const result = await axodendron.signInWithW3(
        session.fromPartition(w3.sessionPartition),
        run.signal,
        { onStage: () => publish('axodendron-builtin') }
      )
      if (result === 'unavailable') {
        return finish('axodendron-failed')
      }
      if (result === 'timeout') {
        return finish('axodendron-timeout')
      }
      if (result === 'session-missing') {
        return finish('axodendron-session-missing')
      }
      if (result === 'certificate-rejected') {
        return finish('axodendron-certificate-rejected')
      }
      if (result === 'proxy-auth-failed') {
        return finish('proxy-auth-failed')
      }
      if (result === 'rollback-failed') {
        return finish('axodendron-rollback-failed')
      }
      if (result === 'chrome-not-found' || result === 'chrome-sso-failed') {
        return finish('axodendron-failed')
      }
      return finish(result)
    } catch {
      return finish(last === 'w3' ? 'w3-failed' : 'axodendron-failed')
    } finally {
      clearTimeout(profileWatch)
      attempt = undefined
    }
  }

  function setStartupProgress(pending: boolean): void {
    refreshOwner()
    if (pending) {
      publish('axodendron-startup')
    } else if (last === 'axodendron-startup') {
      publish('idle')
    }
  }

  return {
    snapshot,
    start,
    cancel,
    setStartupProgress,
    reportRollbackFailure: () => {
      refreshOwner()
      publish('axodendron-rollback-failed')
    }
  }
}
