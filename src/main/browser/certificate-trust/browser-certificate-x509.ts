import { X509Certificate } from 'node:crypto'
import type {
  BrowserCertificateSummary,
  BrowserTrustedCertificateRecord
} from '../../../shared/browser/certificate-trust/browser-trusted-certificate-types'

const PEM_BLOCK_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
const MAX_CHAIN_DEPTH = 10

export type ParsedX509Certificate = {
  x509: X509Certificate
  pem: string
  summary: BrowserCertificateSummary
  primaryHost: string | null
}

function normalizeSha256Fingerprint(fingerprint256: string): string {
  return fingerprint256.replace(/:/g, '').toLowerCase()
}

function toIsoDate(value: string): string {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value
}

function extractCommonName(distinguishedName: string): string {
  for (const line of distinguishedName.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.startsWith('CN=')) {
      const cn = trimmed.slice(3).trim()
      if (cn) {
        return cn
      }
    }
  }
  const firstLine = distinguishedName
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find(Boolean)
  return firstLine ?? distinguishedName.trim()
}

function extractPrimaryHost(x509: X509Certificate): string | null {
  if (x509.subjectAltName) {
    for (const part of x509.subjectAltName.split(',')) {
      const trimmed = part.trim()
      if (trimmed.startsWith('DNS:')) {
        const dns = trimmed.slice(4).trim()
        if (dns) {
          return dns
        }
      }
      if (trimmed.startsWith('IP Address:')) {
        const ip = trimmed.slice('IP Address:'.length).trim()
        if (ip) {
          return ip
        }
      }
    }
  }
  const cn = extractCommonName(x509.subject)
  return cn || null
}

export function toCanonicalPem(rawDer: Buffer): string {
  const base64 = rawDer.toString('base64')
  const lines = base64.match(/.{1,64}/g) ?? [base64]
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`
}

export function parseSingleX509Certificate(input: string | Buffer): ParsedX509Certificate | null {
  try {
    const x509 = new X509Certificate(input)
    const fingerprintSha256 = normalizeSha256Fingerprint(x509.fingerprint256)
    if (!fingerprintSha256) {
      return null
    }
    const subjectName = extractCommonName(x509.subject)
    const issuerName = extractCommonName(x509.issuer)
    return {
      x509,
      pem: toCanonicalPem(x509.raw),
      summary: {
        subjectName: subjectName || 'Unknown',
        issuerName: issuerName || 'Unknown',
        fingerprintSha256,
        validFrom: toIsoDate(x509.validFrom),
        validTo: toIsoDate(x509.validTo),
        isCa: x509.ca
      },
      primaryHost: extractPrimaryHost(x509)
    }
  } catch {
    return null
  }
}

export function parseCertificatesFromBuffer(buffer: Buffer): ParsedX509Certificate[] {
  if (buffer.length === 0) {
    return []
  }
  const text = buffer.toString('utf-8')
  const pemMatches = text.match(PEM_BLOCK_PATTERN)
  if (pemMatches && pemMatches.length > 0) {
    const parsed: ParsedX509Certificate[] = []
    for (const block of pemMatches) {
      const cert = parseSingleX509Certificate(block)
      if (cert) {
        parsed.push(cert)
      }
    }
    return parsed
  }
  const derCert = parseSingleX509Certificate(buffer)
  return derCert ? [derCert] : []
}

export function extractElectronCertificateChainPem(certificate: Electron.Certificate): string[] {
  const chain: string[] = []
  const seen = new Set<string>()
  let current: Electron.Certificate | undefined = certificate
  while (current && chain.length < MAX_CHAIN_DEPTH) {
    const parsed = parseSingleX509Certificate(current.data)
    if (!parsed || seen.has(parsed.summary.fingerprintSha256)) {
      break
    }
    seen.add(parsed.summary.fingerprintSha256)
    chain.push(parsed.pem)
    current = current.issuerCert
  }
  return chain
}

function isWithinValidityWindow(x509: X509Certificate, nowMs: number): boolean {
  const validFrom = Date.parse(x509.validFrom)
  const validTo = Date.parse(x509.validTo)
  if (!Number.isFinite(validFrom) || !Number.isFinite(validTo)) {
    return false
  }
  return nowMs >= validFrom && nowMs <= validTo
}

function verifySignatureLink(child: X509Certificate, issuer: X509Certificate): boolean {
  try {
    return child.checkIssued(issuer) && child.verify(issuer.publicKey)
  } catch {
    return false
  }
}

export function normalizeCertificateHostname(hostname: string | null | undefined): string | null {
  if (!hostname) {
    return null
  }
  const trimmed = hostname.trim().toLowerCase().replace(/:\d+$/, '')
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Verifies a presented leaf/chain against user-trusted site certificates and custom CA certificates.
 * Callers must restrict this to ERR_CERT_AUTHORITY_INVALID so name-mismatch or expiry errors are never bypassed.
 */
export function verifyCertificateChainAgainstTrusted(args: {
  chainPems: string[]
  hostname: string | null
  trustedRecords: readonly BrowserTrustedCertificateRecord[]
  nowMs?: number
}): boolean {
  if (args.chainPems.length === 0 || args.trustedRecords.length === 0) {
    return false
  }
  const chain: ParsedX509Certificate[] = []
  for (const pem of args.chainPems.slice(0, MAX_CHAIN_DEPTH)) {
    const parsed = parseSingleX509Certificate(pem)
    if (!parsed) {
      break
    }
    chain.push(parsed)
  }
  if (chain.length === 0) {
    return false
  }

  const leaf = chain[0]
  const normalizedHost = normalizeCertificateHostname(args.hostname)
  const nowMs = args.nowMs ?? Date.now()

  // 1. Exact leaf certificate match (site certificates).
  for (const record of args.trustedRecords) {
    if (record.kind !== 'site') {
      continue
    }
    if (record.fingerprintSha256 !== leaf.summary.fingerprintSha256) {
      continue
    }
    if (record.source === 'interstitial' && record.host) {
      const recordHost = normalizeCertificateHostname(record.host)
      if (recordHost && normalizedHost && recordHost !== normalizedHost) {
        continue
      }
    }
    return true
  }

  // 2. Cryptographic chain verification against trusted custom CA certificates.
  const trustedCas: ParsedX509Certificate[] = []
  for (const record of args.trustedRecords) {
    if (record.kind !== 'ca') {
      continue
    }
    const parsedCa = parseSingleX509Certificate(record.pem)
    if (parsedCa && isWithinValidityWindow(parsedCa.x509, nowMs)) {
      trustedCas.push(parsedCa)
    }
  }
  if (trustedCas.length === 0) {
    return false
  }

  for (let index = 0; index < chain.length; index++) {
    const current = chain[index]
    if (index > 0) {
      const child = chain[index - 1]
      if (!verifySignatureLink(child.x509, current.x509)) {
        return false
      }
    }
    for (const ca of trustedCas) {
      if (current.summary.fingerprintSha256 === ca.summary.fingerprintSha256) {
        return true
      }
      if (verifySignatureLink(current.x509, ca.x509)) {
        return true
      }
    }
  }

  return false
}
