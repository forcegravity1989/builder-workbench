import { setTimeout as scheduleTimeout } from 'node:timers'
import { session } from 'electron'
import type { InternalAccountLinkStatus } from '../../../shared/workbench/internal-account-link'
import { prepareW3AccountLink } from '../../ipc/w3-account-ipc'
import { ensureActiveOrcaProfile } from '../../orca-profiles/profile-index-store'
import type { createAxodendronAccount } from './axodendron-account'
import type { AxodendronLinkStage } from './axodendron-login-flow'

function statusForAxodendronStage(stage: AxodendronLinkStage): InternalAccountLinkStatus {
  switch (stage) {
    case 'chrome':
      return 'axodendron-chrome'
    case 'builtin':
      return 'axodendron-builtin'
    case 'manual':
      return 'axodendron-manual'
  }
}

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
      const axodendronStatus = await axodendron.status()
      if (!isCurrent()) {
        return finish('cancelled')
      }
      if (axodendronStatus.kind !== 'signed-in' && axodendronStatus.kind !== 'signed-out') {
        return finish('axodendron-unconfirmed')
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
      if (axodendronStatus.kind === 'signed-in') {
        return finish('signed-in')
      }
      const result = await axodendron.signInWithW3(
        session.fromPartition(w3.sessionPartition),
        run.signal,
        { onStage: (stage) => publish(statusForAxodendronStage(stage)) }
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
