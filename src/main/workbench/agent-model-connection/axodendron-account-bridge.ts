import type { Session } from 'electron'
import { isProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { getW3AccountConfig } from '../../w3-account/w3-account-config'
import { readW3LinkSubject } from '../../w3-account/w3-account-link-subject'
import { createSystemChromeSourceDeps } from '../../w3-account/system-chrome-runtime'
import { restoreAxodendronCookie, snapshotAxodendronCookie } from './axodendron-account-cookie'
import {
  installAndConfirmAxodendronCandidate,
  type AxodendronCandidateResult
} from './axodendron-login-flow'
import { collectAxodendronLoginFromSystemChrome } from './axodendron-system-chrome-login'
import type {
  AxodendronLinkResult,
  AxodendronLoginCandidate,
  AxodendronLoginIdentity
} from './axodendron-w3-login'

export async function collectAxodendronCandidate(
  subject: string,
  signal: AbortSignal
): Promise<AxodendronCandidateResult> {
  const config = getW3AccountConfig()
  if (!config.configured) {
    return { kind: 'chrome-sso-failed' }
  }
  const result = await collectAxodendronLoginFromSystemChrome(
    createSystemChromeSourceDeps(signal),
    config,
    signal
  )
  if (result.kind !== 'verified') {
    return result
  }
  return result.w3Subject === subject
    ? { kind: 'verified', candidate: result.candidate }
    : { kind: 'identity-unconfirmed' }
}

export async function installAxodendronBridge({
  partition,
  w3Partition,
  candidate,
  subject,
  signal,
  isCurrent,
  background,
  renewing,
  readIdentity
}: {
  partition: Session
  w3Partition: Session
  candidate: AxodendronLoginCandidate
  subject: string
  signal: AbortSignal
  isCurrent(): boolean
  background?: boolean
  renewing: AxodendronLoginIdentity | null | undefined
  readIdentity(
    signal: AbortSignal
  ): Promise<{
    status: number
    identity: AxodendronLoginIdentity | undefined
    proxyAuthenticationFailed?: true
  }>
}): Promise<AxodendronLinkResult> {
  if (background) {
    const latest = await readIdentity(signal)
    if (!isCurrent()) {
      return 'cancelled'
    }
    if (latest.proxyAuthenticationFailed) {
      return 'proxy-auth-failed'
    }
    if (!renewing) {
      if (latest.status !== 401) {
        return 'identity-unconfirmed'
      }
    } else if (
      candidate.identity.id !== renewing.id ||
      (latest.identity
        ? latest.identity.id !== renewing.id || latest.identity.username !== subject
        : latest.status !== 401)
    ) {
      return 'identity-unconfirmed'
    }
  }
  const latest = await readW3LinkSubject(w3Partition, signal)
  if (!isCurrent()) {
    return 'cancelled'
  }
  if (latest !== subject) {
    return 'identity-unconfirmed'
  }
  return installAndConfirmAxodendronCandidate({
    candidate,
    expectedSubject: subject,
    signal,
    isCurrent,
    snapshotCookie: () => snapshotAxodendronCookie(partition),
    writeCookie: (cookie) => partition.cookies.set(cookie),
    readIdentity: async (readSignal) => {
      const result = await readIdentity(readSignal)
      if (result.proxyAuthenticationFailed) {
        return { proxyAuthenticationFailed: true }
      }
      try {
        if ((await readW3LinkSubject(w3Partition, readSignal)) !== subject) {
          return undefined
        }
      } catch (error) {
        if (isProxyAuthenticationError(error)) {
          return { proxyAuthenticationFailed: true }
        }
        return undefined
      }
      return result.identity
    },
    restoreCookie: (previous) => restoreAxodendronCookie(partition, previous),
    flushStore: () => partition.cookies.flushStore()
  })
}
