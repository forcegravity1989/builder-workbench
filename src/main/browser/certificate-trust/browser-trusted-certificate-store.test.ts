import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  TEST_CA_SIGNED_LEAF_CERT_PEM,
  TEST_ROOT_CA_CERT_PEM,
  TEST_UNRELATED_SELF_SIGNED_CERT_PEM
} from './browser-certificate-test-fixtures'
import { parseCertificatesFromBuffer, parseSingleX509Certificate } from './browser-certificate-x509'
import { BrowserTrustedCertificateStore } from './browser-trusted-certificate-store'
import { BrowserCertificateTrustController } from './browser-certificate-trust-controller'
import { formatCertificateFingerprint } from '../../../shared/browser/certificate-trust/browser-trusted-certificate-types'

const FIXED_NOW_MS = Date.parse('2026-12-23T12:00:00.000Z')
const tempDirs: string[] = []

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bw-cert-trust-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function asElectronCert(pem: string, issuerCert?: Electron.Certificate): Electron.Certificate {
  return {
    data: pem,
    issuerName: '',
    subjectName: '',
    serialNumber: '',
    validStart: 0,
    validExpiry: 0,
    fingerprint: '',
    issuer: {
      commonName: '',
      organizations: [],
      organizationUnits: [],
      locality: '',
      state: '',
      country: ''
    },
    subject: {
      commonName: '',
      organizations: [],
      organizationUnits: [],
      locality: '',
      state: '',
      country: ''
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron.Certificate types issuerCert non-optional even for leaf-only mocks.
    issuerCert: issuerCert as Electron.Certificate
  }
}

describe('browser-certificate-x509 and BrowserTrustedCertificateStore', () => {
  it('parses PEM, multi-PEM bundles, and raw DER certificates while rejecting invalid input', () => {
    const leaf = parseSingleX509Certificate(TEST_CA_SIGNED_LEAF_CERT_PEM)
    const ca = parseSingleX509Certificate(TEST_ROOT_CA_CERT_PEM)
    expect(leaf).not.toBeNull()
    expect(ca).not.toBeNull()
    expect(leaf!.summary.subjectName).toBe('intranet.example.test')
    expect(leaf!.summary.issuerName).toBe('Workbench Test Root CA')
    expect(leaf!.summary.isCa).toBe(false)
    expect(ca!.summary.isCa).toBe(true)
    expect(formatCertificateFingerprint(leaf!.summary.fingerprintSha256)).toMatch(
      /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/
    )

    const bundle = parseCertificatesFromBuffer(
      Buffer.from(`${TEST_CA_SIGNED_LEAF_CERT_PEM}\n${TEST_ROOT_CA_CERT_PEM}`, 'utf-8')
    )
    expect(bundle).toHaveLength(2)

    const derParsed = parseCertificatesFromBuffer(ca!.x509.raw)
    expect(derParsed).toHaveLength(1)
    expect(derParsed[0].summary.fingerprintSha256).toBe(ca!.summary.fingerprintSha256)

    expect(parseCertificatesFromBuffer(Buffer.from('not a certificate', 'utf-8'))).toEqual([])
    expect(parseCertificatesFromBuffer(Buffer.alloc(0))).toEqual([])
  })

  it('persists interstitial site trust across restarts and strictly rejects other hosts or certs', () => {
    const dir = createTempDir()
    const store = new BrowserTrustedCertificateStore(() => FIXED_NOW_MS)
    store.configure(dir)

    const saved = store.addInterstitialSiteCertificate({
      certificatePem: TEST_CA_SIGNED_LEAF_CERT_PEM,
      hostname: 'intranet.example.test'
    })
    expect(saved).not.toBeNull()
    expect(saved!.kind).toBe('site')
    expect(saved!.source).toBe('interstitial')
    expect(saved!.host).toBe('intranet.example.test')

    // Reload from disk in a fresh store instance (simulates app restart).
    const reloaded = new BrowserTrustedCertificateStore(() => FIXED_NOW_MS)
    reloaded.configure(dir)
    expect(reloaded.list()).toHaveLength(1)
    expect(reloaded.list()[0].fingerprintSha256).toBe(saved!.fingerprintSha256)

    // Matches exact cert + hostname.
    expect(reloaded.matchesPemChain([TEST_CA_SIGNED_LEAF_CERT_PEM], 'intranet.example.test')).toBe(
      true
    )
    // Rejects different hostname for interstitial-pinned cert.
    expect(reloaded.matchesPemChain([TEST_CA_SIGNED_LEAF_CERT_PEM], 'other.example.test')).toBe(
      false
    )
    // Rejects unrelated certificate even on the same hostname.
    expect(
      reloaded.matchesPemChain([TEST_UNRELATED_SELF_SIGNED_CERT_PEM], 'intranet.example.test')
    ).toBe(false)

    // Revoke removes from disk and immediately stops matching.
    const removed = reloaded.remove(saved!.id)
    expect(removed.removed?.id).toBe(saved!.id)
    expect(removed.entries).toEqual([])
    expect(reloaded.matchesPemChain([TEST_CA_SIGNED_LEAF_CERT_PEM], 'intranet.example.test')).toBe(
      false
    )

    const afterRevokeReload = new BrowserTrustedCertificateStore(() => FIXED_NOW_MS)
    afterRevokeReload.configure(dir)
    expect(afterRevokeReload.list()).toEqual([])
  })

  it('imports custom CA certificates and cryptographically verifies signed leaf certs while rejecting untrusted certs', () => {
    const dir = createTempDir()
    const store = new BrowserTrustedCertificateStore(() => FIXED_NOW_MS)
    store.configure(dir)

    const imported = store.importFromBuffer(Buffer.from(TEST_ROOT_CA_CERT_PEM, 'utf-8'))
    expect(imported).not.toBeNull()
    expect(imported!.added).toHaveLength(1)
    expect(imported!.added[0].kind).toBe('ca')
    expect(imported!.added[0].source).toBe('imported')

    // Re-importing the same CA skips duplicate.
    const duplicate = store.importFromBuffer(Buffer.from(TEST_ROOT_CA_CERT_PEM, 'utf-8'))
    expect(duplicate!.added).toHaveLength(0)
    expect(duplicate!.skippedDuplicates).toBe(1)

    // Leaf signed by the imported CA is trusted.
    expect(store.matchesPemChain([TEST_CA_SIGNED_LEAF_CERT_PEM], 'intranet.example.test')).toBe(
      true
    )
    // Unrelated self-signed cert is strictly rejected.
    expect(
      store.matchesPemChain([TEST_UNRELATED_SELF_SIGNED_CERT_PEM], 'untrusted.example.test')
    ).toBe(false)
  })
})

describe('BrowserCertificateTrustController permanent trust, temporary bypass, and revocation', () => {
  it('supports permanent trust via setCertificateVerifyProc, temporary proceed, and immediate revocation', async () => {
    const dir = createTempDir()
    const trustedStore = new BrowserTrustedCertificateStore(() => FIXED_NOW_MS)
    trustedStore.configure(dir)

    let verifyProc:
      | ((request: Electron.Request, callback: (verificationResult: number) => void) => void)
      | null = null
    const closeAllConnections = vi.fn(async () => {})
    const sessionMock = {
      webRequest: { onBeforeRequest: vi.fn() },
      setCertificateVerifyProc: vi.fn((proc) => {
        verifyProc = proc
      }),
      closeAllConnections
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: controller only uses webRequest, setCertificateVerifyProc, and closeAllConnections.
    const session = sessionMock as unknown as Electron.Session

    const loadURL = vi.fn(async () => {})
    const guestMock = {
      id: 101,
      session,
      isDestroyed: () => false,
      loadURL
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: controller only reads id, session, isDestroyed, and loadURL.
    const guest = guestMock as unknown as Electron.WebContents

    const failureUpdates: {
      failure: ReturnType<BrowserCertificateTrustController['getFailure']>
    }[] = []
    const controller = new BrowserCertificateTrustController({
      resolveManagedGuestContext: () => ({
        browserPageId: 'page-1',
        worktreeId: 'wt-1',
        sessionProfileId: 'default',
        owner: 'desktop-webview'
      }),
      resolveWebContentsIdForPage: (pageId) => (pageId === 'page-1' ? 101 : null),
      resolveWebContents: (id) => (id === 101 ? guest : null),
      onFailureChanged: (_wcId, failure) => failureUpdates.push({ failure }),
      now: () => FIXED_NOW_MS,
      createChallengeId: () => 'challenge-1',
      trustedStore
    })

    controller.installSessionRequestGuard(session)
    expect(verifyProc).not.toBeNull()

    // 1. First visit triggers certificate error and records certificate summary.
    const cb1 = vi.fn()
    controller.handleCertificateError({
      event: { preventDefault: vi.fn() },
      webContents: guest,
      url: 'https://intranet.example.test/dashboard',
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      certificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
      callback: cb1,
      isMainFrame: true
    })
    expect(cb1).toHaveBeenCalledWith(false)
    const failure = controller.getFailure('page-1')
    expect(failure?.challengeId).toBe('challenge-1')
    expect(failure?.certificate?.subjectName).toBe('intranet.example.test')
    expect(failure?.certificate?.issuerName).toBe('Workbench Test Root CA')

    // 2. Permanent trust persists cert and reloads the page.
    const trustResult = controller.trustPermanently('page-1', 'challenge-1')
    expect(trustResult).toEqual({ ok: true })
    expect(loadURL).toHaveBeenCalledWith('https://intranet.example.test/dashboard')
    expect(controller.listTrustedCertificates()).toHaveLength(1)

    // 3. setCertificateVerifyProc accepts trusted cert on ERR_CERT_AUTHORITY_INVALID only.
    const verifyCbTrusted = vi.fn()
    verifyProc!(
      {
        hostname: 'intranet.example.test',
        certificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
        validatedCertificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
        isIssuedByKnownRoot: false,
        verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        errorCode: -202
      },
      verifyCbTrusted
    )
    expect(verifyCbTrusted).toHaveBeenCalledWith(0)

    // Never bypasses ERR_CERT_DATE_INVALID or untrusted cert.
    const verifyCbExpired = vi.fn()
    verifyProc!(
      {
        hostname: 'intranet.example.test',
        certificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
        validatedCertificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
        isIssuedByKnownRoot: false,
        verificationResult: 'net::ERR_CERT_DATE_INVALID',
        errorCode: -201
      },
      verifyCbExpired
    )
    expect(verifyCbExpired).toHaveBeenCalledWith(-3)

    const verifyCbUntrusted = vi.fn()
    verifyProc!(
      {
        hostname: 'untrusted.example.test',
        certificate: asElectronCert(TEST_UNRELATED_SELF_SIGNED_CERT_PEM),
        validatedCertificate: asElectronCert(TEST_UNRELATED_SELF_SIGNED_CERT_PEM),
        isIssuedByKnownRoot: false,
        verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        errorCode: -202
      },
      verifyCbUntrusted
    )
    expect(verifyCbUntrusted).toHaveBeenCalledWith(-3)

    // 4. Revoking immediately closes connections and restores interception.
    const id = controller.listTrustedCertificates()[0].id
    const revoked = await controller.revokeTrustedCertificate(id)
    expect(revoked.removed).toBe(true)
    expect(revoked.entries).toEqual([])
    expect(closeAllConnections).toHaveBeenCalledTimes(1)

    const verifyCbAfterRevoke = vi.fn()
    verifyProc!(
      {
        hostname: 'intranet.example.test',
        certificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
        validatedCertificate: asElectronCert(TEST_CA_SIGNED_LEAF_CERT_PEM),
        isIssuedByKnownRoot: false,
        verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
        errorCode: -202
      },
      verifyCbAfterRevoke
    )
    expect(verifyCbAfterRevoke).toHaveBeenCalledWith(-3)

    // 5. Temporary "Proceed Anyway (Unsafe)" still works session-only without persisting.
    const cb2 = vi.fn()
    controller.handleCertificateError({
      event: { preventDefault: vi.fn() },
      webContents: guest,
      url: 'https://untrusted.example.test/',
      error: 'net::ERR_CERT_AUTHORITY_INVALID',
      certificate: asElectronCert(TEST_UNRELATED_SELF_SIGNED_CERT_PEM),
      callback: cb2,
      isMainFrame: true
    })
    expect(cb2).toHaveBeenCalledWith(false)
    expect(controller.proceed('page-1', 'challenge-1')).toEqual({ ok: true })
    expect(controller.listTrustedCertificates()).toEqual([])
  })
})
