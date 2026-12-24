import { app } from 'electron'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  BrowserTrustedCertificateKind,
  BrowserTrustedCertificateListItem,
  BrowserTrustedCertificateRecord,
  BrowserTrustedCertificateSource
} from '../../../shared/browser/certificate-trust/browser-trusted-certificate-types'
import { durableWriteTempPath, writeFileDurableSync } from '../../filesystem/durable-file-write'
import {
  extractElectronCertificateChainPem,
  parseCertificatesFromBuffer,
  parseSingleX509Certificate,
  verifyCertificateChainAgainstTrusted
} from './browser-certificate-x509'

const TRUSTED_CERTIFICATES_FILE_NAME = 'browser-trusted-certificates.json'
const MAX_TRUSTED_CERTIFICATES = 128

function toListItem(record: BrowserTrustedCertificateRecord): BrowserTrustedCertificateListItem {
  const { pem: _pem, ...item } = record
  return item
}

function isValidKind(value: unknown): value is BrowserTrustedCertificateKind {
  return value === 'site' || value === 'ca'
}

function isValidSource(value: unknown): value is BrowserTrustedCertificateSource {
  return value === 'interstitial' || value === 'imported'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStoredRecord(value: unknown): BrowserTrustedCertificateRecord | null {
  if (!isRecord(value)) {
    return null
  }
  const raw = value
  if (
    typeof raw.id !== 'string' ||
    !isValidKind(raw.kind) ||
    !isValidSource(raw.source) ||
    typeof raw.fingerprintSha256 !== 'string' ||
    typeof raw.pem !== 'string' ||
    typeof raw.addedAt !== 'number'
  ) {
    return null
  }
  const parsed = parseSingleX509Certificate(raw.pem)
  if (!parsed || parsed.summary.fingerprintSha256 !== raw.fingerprintSha256.toLowerCase()) {
    return null
  }
  const host = typeof raw.host === 'string' && raw.host.trim().length > 0 ? raw.host.trim() : null
  return {
    id: raw.id,
    kind: raw.kind,
    source: raw.source,
    fingerprintSha256: parsed.summary.fingerprintSha256,
    subjectName: parsed.summary.subjectName,
    issuerName: parsed.summary.issuerName,
    host,
    validFrom: parsed.summary.validFrom,
    validTo: parsed.summary.validTo,
    addedAt: raw.addedAt,
    pem: parsed.pem
  }
}

export class BrowserTrustedCertificateStore {
  private filePathOverride: string | null = null
  private cached: { path: string; records: BrowserTrustedCertificateRecord[] } | null = null

  constructor(private readonly now: () => number = () => Date.now()) {}

  configure(profileDirectory: string): void {
    this.filePathOverride = join(profileDirectory, TRUSTED_CERTIFICATES_FILE_NAME)
    this.cached = null
  }

  private resolveStorePath(): string {
    return this.filePathOverride ?? join(app.getPath('userData'), TRUSTED_CERTIFICATES_FILE_NAME)
  }

  private loadRecords(): BrowserTrustedCertificateRecord[] {
    let filePath: string
    try {
      filePath = this.resolveStorePath()
    } catch {
      return []
    }
    if (this.cached?.path === filePath) {
      return this.cached.records
    }
    let records: BrowserTrustedCertificateRecord[] = []
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf-8'))
      if (isRecord(parsed) && Array.isArray(parsed.certificates)) {
        const seenIds = new Set<string>()
        for (const item of parsed.certificates) {
          const record = parseStoredRecord(item)
          if (record && !seenIds.has(record.id)) {
            seenIds.add(record.id)
            records.push(record)
          }
        }
      }
    } catch {
      records = []
    }
    this.cached = { path: filePath, records }
    return records
  }

  private persistRecords(records: BrowserTrustedCertificateRecord[]): void {
    const bounded = records.slice(0, MAX_TRUSTED_CERTIFICATES)
    try {
      const filePath = this.resolveStorePath()
      this.cached = { path: filePath, records: bounded }
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileDurableSync(
        durableWriteTempPath(filePath),
        filePath,
        `${JSON.stringify({ version: 1, certificates: bounded }, null, 2)}\n`
      )
    } catch (error) {
      console.error('[browser-trusted-certificates] Could not save trusted certificates:', error)
    }
  }

  list(): BrowserTrustedCertificateListItem[] {
    return this.loadRecords().map(toListItem)
  }

  addInterstitialSiteCertificate(args: {
    certificatePem: string
    hostname: string
  }): BrowserTrustedCertificateListItem | null {
    const parsed = parseSingleX509Certificate(args.certificatePem)
    const normalizedHost = args.hostname.trim().toLowerCase()
    if (!parsed || !normalizedHost) {
      return null
    }
    const id = `site:${normalizedHost}:${parsed.summary.fingerprintSha256}`
    const existing = this.loadRecords()
    const already = existing.find((item) => item.id === id)
    if (already) {
      return toListItem(already)
    }
    const record: BrowserTrustedCertificateRecord = {
      id,
      kind: 'site',
      source: 'interstitial',
      fingerprintSha256: parsed.summary.fingerprintSha256,
      subjectName: parsed.summary.subjectName,
      issuerName: parsed.summary.issuerName,
      host: normalizedHost,
      validFrom: parsed.summary.validFrom,
      validTo: parsed.summary.validTo,
      addedAt: this.now(),
      pem: parsed.pem
    }
    this.persistRecords([record, ...existing])
    return toListItem(record)
  }

  importFromBuffer(buffer: Buffer): {
    added: BrowserTrustedCertificateListItem[]
    skippedDuplicates: number
    entries: BrowserTrustedCertificateListItem[]
  } | null {
    const parsedCerts = parseCertificatesFromBuffer(buffer)
    if (parsedCerts.length === 0) {
      return null
    }
    const current = [...this.loadRecords()]
    const added: BrowserTrustedCertificateListItem[] = []
    let skippedDuplicates = 0

    for (const parsed of parsedCerts) {
      const kind: BrowserTrustedCertificateKind = parsed.summary.isCa ? 'ca' : 'site'
      const id = `${kind}:${parsed.summary.fingerprintSha256}`
      const duplicate = current.some(
        (item) =>
          item.id === id ||
          (item.kind === kind && item.fingerprintSha256 === parsed.summary.fingerprintSha256)
      )
      if (duplicate) {
        skippedDuplicates += 1
        continue
      }
      const record: BrowserTrustedCertificateRecord = {
        id,
        kind,
        source: 'imported',
        fingerprintSha256: parsed.summary.fingerprintSha256,
        subjectName: parsed.summary.subjectName,
        issuerName: parsed.summary.issuerName,
        host: kind === 'site' ? parsed.primaryHost : null,
        validFrom: parsed.summary.validFrom,
        validTo: parsed.summary.validTo,
        addedAt: this.now(),
        pem: parsed.pem
      }
      current.unshift(record)
      added.push(toListItem(record))
    }

    if (added.length > 0) {
      this.persistRecords(current)
    }
    return {
      added,
      skippedDuplicates,
      entries: this.loadRecords().map(toListItem)
    }
  }

  remove(id: string): {
    removed: BrowserTrustedCertificateRecord | null
    entries: BrowserTrustedCertificateListItem[]
  } {
    const existing = this.loadRecords()
    const target = existing.find((item) => item.id === id) ?? null
    if (!target) {
      return { removed: null, entries: existing.map(toListItem) }
    }
    const next = existing.filter((item) => item.id !== id)
    this.persistRecords(next)
    return { removed: target, entries: next.map(toListItem) }
  }

  matchesElectronCertificate(certificate: Electron.Certificate, hostname: string | null): boolean {
    const records = this.loadRecords()
    if (records.length === 0) {
      return false
    }
    const chainPems = extractElectronCertificateChainPem(certificate)
    return verifyCertificateChainAgainstTrusted({
      chainPems,
      hostname,
      trustedRecords: records,
      nowMs: this.now()
    })
  }

  matchesPemChain(chainPems: string[], hostname: string | null): boolean {
    const records = this.loadRecords()
    if (records.length === 0) {
      return false
    }
    return verifyCertificateChainAgainstTrusted({
      chainPems,
      hostname,
      trustedRecords: records,
      nowMs: this.now()
    })
  }
}

export const browserTrustedCertificateStore = new BrowserTrustedCertificateStore()

export function configureBrowserTrustedCertificateStore(profileDirectory: string): void {
  browserTrustedCertificateStore.configure(profileDirectory)
}
