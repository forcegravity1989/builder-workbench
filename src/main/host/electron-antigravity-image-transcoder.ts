import { nativeImage } from 'electron'
import type { AntigravityImageTranscoder } from '../antigravity/antigravity-image-payload-optimizer'

/** Electron `nativeImage`-backed JPEG downscaler for the Antigravity relay image budget optimizer. */
export const electronAntigravityImageTranscoder: AntigravityImageTranscoder = ({
  buffer,
  maxDimension,
  jpegQuality
}) => {
  try {
    const image = nativeImage.createFromBuffer(buffer)
    if (image.isEmpty()) {
      return null
    }
    const { width, height } = image.getSize()
    if (width <= 0 || height <= 0) {
      return null
    }
    const longestEdge = Math.max(width, height)
    const target =
      longestEdge > maxDimension
        ? width >= height
          ? image.resize({ width: maxDimension, quality: 'good' })
          : image.resize({ height: maxDimension, quality: 'good' })
        : image
    const jpeg = target.toJPEG(jpegQuality)
    if (jpeg.length === 0) {
      return null
    }
    return { buffer: jpeg, mimeType: 'image/jpeg' }
  } catch {
    return null
  }
}
