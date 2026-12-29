import { z } from 'zod'
import { detectBrowserImageMimeType } from '../file-content/image-file-signature'
import {
  readPngDimensions,
  readRasterImageDimensions
} from '../file-preview/raster-image-dimensions'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PROVIDER_ICON_EDGE = 64
export const MAX_PROVIDER_ICON_SOURCE_BYTES = 2 * 1024 * 1024
const PNG_PREFIX = 'data:image/png;base64,'

function isNormalizedIcon(src: string): boolean {
  const encoded = src.slice(PNG_PREFIX.length)
  if (
    !src.startsWith(PNG_PREFIX) ||
    encoded.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)
  ) {
    return false
  }
  const header = Uint8Array.from(atob(encoded.slice(0, 32)), (char) => char.charCodeAt(0))
  const size = readPngDimensions(header)
  return size !== null && size.width <= PROVIDER_ICON_EDGE && size.height <= PROVIDER_ICON_EDGE
}

export const ProviderIconImageSchema = lazyZodSchema(() =>
  z
    .object({
      kind: z.literal('image'),
      src: z
        .string()
        .max(PNG_PREFIX.length + 32 * 1024)
        .refine(isNormalizedIcon)
    })
    .strict()
)
export type ProviderIconImage = z.infer<typeof ProviderIconImageSchema>

export const ProviderIconRequestSchema = lazyZodSchema(() =>
  z
    .object({
      kind: z.enum(['favicon', 'favicon-fallback']),
      url: z.string().trim().min(1).max(4096)
    })
    .strict()
)
export type ProviderIconRequest = z.infer<typeof ProviderIconRequestSchema>
export type ProviderIconSource = { bytes: Uint8Array; canTryFallback?: true }

export function providerIconMimeType(bytes: Uint8Array): string | null {
  if (bytes.length === 0 || bytes.length > MAX_PROVIDER_ICON_SOURCE_BYTES) {
    return null
  }
  const mime =
    bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0
      ? 'image/x-icon'
      : detectBrowserImageMimeType(bytes)
  if (mime === 'image/svg+xml') {
    return mime
  }
  if (
    mime !== 'image/png' &&
    mime !== 'image/jpeg' &&
    mime !== 'image/webp' &&
    mime !== 'image/x-icon'
  ) {
    return null
  }
  const size = readRasterImageDimensions(bytes)
  return size && size.width * size.height <= 16 * 1024 * 1024 ? mime : null
}
