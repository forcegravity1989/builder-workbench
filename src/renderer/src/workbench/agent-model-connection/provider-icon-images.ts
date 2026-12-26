import {
  MAX_PROVIDER_ICON_SOURCE_BYTES,
  PROVIDER_ICON_EDGE,
  ProviderIconImageSchema,
  providerIconMimeType,
  type ProviderIconImage,
  type ProviderIconRequest
} from '../../../../shared/workbench/provider-icon'
import { modelConnectionCall } from './model-connection-data'

async function rasterize(bytes: Uint8Array): Promise<ProviderIconImage | null> {
  const mime = providerIconMimeType(bytes)
  if (!mime) {
    return null
  }
  const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: mime }))
  try {
    // Chromium's SVG-as-image mode disables scripts and external resources. Never mount SVG markup.
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) {
      return null
    }
    const scale = Math.min(1, PROVIDER_ICON_EDGE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) {
      return null
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const result = ProviderIconImageSchema.safeParse({
      kind: 'image',
      src: canvas.toDataURL('image/png')
    })
    return result.success ? result.data : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function uploadProviderIcon(file: File): Promise<ProviderIconImage | null> {
  return file.size > MAX_PROVIDER_ICON_SOURCE_BYTES
    ? null
    : rasterize(new Uint8Array(await file.arrayBuffer()))
}

export async function downloadProviderIcon(
  input: ProviderIconRequest,
  current: () => boolean
): Promise<ProviderIconImage | null> {
  const result = await modelConnectionCall((api) => api.loadProviderIcon(input))
  if (!current() || !result.ok || !result.value) {
    return null
  }
  const icon = await rasterize(result.value.bytes)
  if (!icon && input.kind === 'favicon' && result.value.canTryFallback && current()) {
    return downloadProviderIcon({ ...input, kind: 'favicon-fallback' }, current)
  }
  return icon
}

export function providerIconHttpsAddress(raw: string): URL | null {
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}
