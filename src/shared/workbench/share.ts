import { z } from 'zod'

/**
 * The self-hosted service's per-share cap (`BW_SHARE_MAX_BYTES`, default in
 * `services/bw-share/src/config.mjs`). Larger content is rejected before it reaches the network.
 */
export const SHARE_MAX_CONTENT_BYTES = 200 * 1024 * 1024

export const ShareSourceSchema = z.object({ sourceKey: z.string().min(1).max(8192) }).strict()

export const ShareListSchema = z.object({}).strict()

/** Reading the current share endpoint takes no parameters. */
export const ShareEndpointQuerySchema = z.object({}).strict()

/**
 * An operator's override of the team share service. Validation of the URL scheme happens on the
 * host (it owns the transport); this only bounds length so a pasted blob cannot fill the record.
 */
export const ShareEndpointUpdateSchema = z
  .object({
    serverUrl: z.string().min(1).max(2048),
    enrollKey: z.string().max(512)
  })
  .strict()

export type ShareEndpointView = {
  serverUrl: string
  enrollKey: string
  /** True while sharing still points at the compiled default rather than a team override. */
  isDefault: boolean
}

/**
 * The service answers 400 when a name carries a control character (`services/bw-share/src/payload.mjs`),
 * and it refuses the whole upload for it — so reject that here, where the message can name the file.
 */
function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code < 32 || code === 127) {
      return true
    }
  }
  return false
}

const PRINTABLE_NAME_MESSAGE = 'must not contain control characters'

export const SharePublishSchema = z
  .object({
    sourceKey: z.string().min(1).max(8192),
    content: z.string().min(1),
    fileName: z
      .string()
      .min(1)
      .max(255)
      .refine((value) => !hasControlCharacter(value), `fileName ${PRINTABLE_NAME_MESSAGE}`),
    title: z
      .string()
      .max(200)
      .refine((value) => !hasControlCharacter(value), `title ${PRINTABLE_NAME_MESSAGE}`)
      .optional()
  })
  .strict()

export type ShareRecordView = {
  id: string
  url: string
  /** Empty when the service keeps links forever (`BW_SHARE_RETENTION_DAYS=0`). */
  expiresAt: string
  updatedAt: string
}

export type SharePublishResult = ShareRecordView & {
  change: 'created' | 'updated'
}

/** One link this machine created; `sourceKey` is the file it was shared from. */
export type ShareListEntry = ShareRecordView & { sourceKey: string }

export type ShareResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: ShareErrorCode; message: string } }

export type ShareErrorCode =
  | 'unauthorized'
  /** The service refused the record's edit token; the link cannot be updated from this device. */
  | 'forbidden'
  /**
   * The record's edit token no longer matches the link, so the host dropped the record: the row is
   * gone from this machine, but the public link may still work until an operator deletes it.
   */
  | 'stale-record'
  | 'too-large'
  | 'rate-limited'
  | 'busy'
  /** The service's device-token registry is full; only an operator can clear it. */
  | 'enrollment-full'
  /** The service could not read its device-token registry and refuses new shares. */
  | 'registry-unavailable'
  /** This machine's own record index could not be read, so the list is not trustworthy. */
  | 'records-unreadable'
  | 'not-found'
  | 'unsupported'
  /** The share endpoint an operator typed is not a usable http(s) URL. */
  | 'invalid-endpoint'
  | 'network'
  | 'server'
  | 'unknown'

export function shareContentByteLength(content: string): number {
  return new TextEncoder().encode(content).byteLength
}
