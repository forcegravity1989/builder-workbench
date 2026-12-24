import { toSecureCertificateEndpoint } from '../../../shared/browser/navigation/browser-url'
import type { BrowserCertificateSummary } from '../../../shared/browser/certificate-trust/browser-trusted-certificate-types'
import {
  extractElectronCertificateChainPem,
  parseSingleX509Certificate
} from './browser-certificate-x509'
import { SUPPORTED_CERTIFICATE_ERROR } from './browser-certificate-identity'
import type { BrowserTrustedCertificateStore } from './browser-trusted-certificate-store'
import type { BrowserSessionCertificateDecisions } from './browser-session-certificate-decisions'

export type RevokedCertificateMatch = {
  navigationUrl: string
  origin: string
  hostname: string
  displayHost: string
  secureEndpoint: string
  leafCertificateSha256: string
  certificatePem: string
  certificate?: BrowserCertificateSummary
}

type RevokedCertificateEnforcement = {
  matchHost: string
  hostname: string
  chainPems: string[]
  certificatePem: string
  leafCertificateSha256: string
  certificate?: BrowserCertificateSummary
}

/**
 * Tracks certificates approved in this process so revoking one immediately blocks
 * subsequent requests instead of waiting for Chromium's in-memory CachingCertVerifier to expire.
 */
export class BrowserCertificateRevocationEnforcer {
  private readonly approvedCertsByHostname = new Map<
    string,
    Map<
      string,
      { chainPems: string[]; certificatePem: string; certificate?: BrowserCertificateSummary }
    >
  >()
  private readonly revokedByKey = new Map<string, RevokedCertificateEnforcement>()

  get hasActiveRevocations(): boolean {
    return this.revokedByKey.size > 0
  }

  recordApproved(hostname: string, certificate: Electron.Certificate): void {
    const normalizedHost = hostname.trim().toLowerCase()
    if (!normalizedHost) {
      return
    }
    const chainPems = extractElectronCertificateChainPem(certificate)
    if (chainPems.length === 0) {
      return
    }
    const parsed = parseSingleX509Certificate(chainPems[0])
    if (!parsed) {
      return
    }
    let byFp = this.approvedCertsByHostname.get(normalizedHost)
    if (!byFp) {
      byFp = new Map()
      this.approvedCertsByHostname.set(normalizedHost, byFp)
    }
    byFp.set(parsed.summary.fingerprintSha256, {
      chainPems,
      certificatePem: parsed.pem,
      certificate: parsed.summary
    })
  }

  registerRevocation(
    removed: { kind: 'site' | 'ca'; host: string | null; fingerprintSha256: string; pem: string },
    trustedStore: BrowserTrustedCertificateStore
  ): void {
    const parsedRemoved = parseSingleX509Certificate(removed.pem)
    if (removed.kind === 'site' && removed.host && parsedRemoved) {
      const matchHost = removed.host.trim().toLowerCase()
      const hostname = matchHost.split(':')[0] ?? matchHost
      const chainPems = [parsedRemoved.pem]
      if (!trustedStore.matchesPemChain(chainPems, hostname)) {
        this.revokedByKey.set(`${matchHost}:${removed.fingerprintSha256}`, {
          matchHost,
          hostname,
          chainPems,
          certificatePem: parsedRemoved.pem,
          leafCertificateSha256: parsedRemoved.summary.fingerprintSha256,
          certificate: parsedRemoved.summary
        })
      }
      return
    }
    for (const [hostname, byFp] of this.approvedCertsByHostname.entries()) {
      for (const [fp, approved] of byFp.entries()) {
        if (!trustedStore.matchesPemChain(approved.chainPems, hostname)) {
          this.revokedByKey.set(`${hostname}:${fp}`, {
            matchHost: hostname,
            hostname,
            chainPems: approved.chainPems,
            certificatePem: approved.certificatePem,
            leafCertificateSha256: fp,
            certificate: approved.certificate
          })
        }
      }
    }
  }

  matchRevokedRequest(args: {
    session: Electron.Session
    url: string
    trustedStore: BrowserTrustedCertificateStore
    decisions: BrowserSessionCertificateDecisions
  }): RevokedCertificateMatch | null {
    if (this.revokedByKey.size === 0) {
      return null
    }
    let parsed: URL
    try {
      parsed = new URL(args.url)
    } catch {
      return null
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'wss:') {
      return null
    }
    const host = parsed.host.toLowerCase()
    const hostname = parsed.hostname.toLowerCase()
    const endpoint = toSecureCertificateEndpoint(args.url)
    for (const [key, revoked] of this.revokedByKey.entries()) {
      if (revoked.matchHost !== host && revoked.matchHost !== hostname) {
        continue
      }
      if (args.trustedStore.matchesPemChain(revoked.chainPems, hostname)) {
        this.revokedByKey.delete(key)
        continue
      }
      if (
        endpoint &&
        args.decisions.trusts(args.session, {
          secureEndpoint: endpoint,
          leafCertificateSha256: revoked.leafCertificateSha256,
          error: SUPPORTED_CERTIFICATE_ERROR
        })
      ) {
        continue
      }
      if (!endpoint) {
        return null
      }
      return {
        navigationUrl: args.url,
        origin: parsed.origin,
        hostname: parsed.hostname,
        displayHost: parsed.host,
        secureEndpoint: endpoint,
        leafCertificateSha256: revoked.leafCertificateSha256,
        certificatePem: revoked.certificatePem,
        certificate: revoked.certificate
      }
    }
    return null
  }
}
