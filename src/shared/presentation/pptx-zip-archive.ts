import { unzipSync, type Unzipped } from 'fflate'
import { PRESENTATION_MAX_BYTES, type PresentationParseErrorCode } from './presentation-types'

const MAX_ZIP_ENTRIES = 2000
const MAX_ZIP_ENTRY_BYTES = 32 * 1024 * 1024
const MAX_ZIP_TOTAL_BYTES = 128 * 1024 * 1024

class ZipLimitExceededError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipLimitExceededError'
  }
}

function isOle2CompoundDoc(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  )
}

function isZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  )
}

export type UnzipPptxResult =
  | { ok: true; files: Unzipped }
  | { ok: false; errorCode: PresentationParseErrorCode; message: string }

export function unzipPptxArchive(bytes: Uint8Array): UnzipPptxResult {
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      errorCode: 'empty',
      message: '无法读取此演示文稿：文件为空（0 字节）。'
    }
  }
  if (bytes.byteLength > PRESENTATION_MAX_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1)
    return {
      ok: false,
      errorCode: 'too_large',
      message: `演示文稿体积为 ${mb} MB，超过内置预览上限 30 MB，请使用系统默认应用打开。`
    }
  }
  if (isOle2CompoundDoc(bytes)) {
    return {
      ok: false,
      errorCode: 'encrypted',
      message:
        '此演示文稿已加密或为旧版二进制 .ppt 格式，暂不支持直接预览；请解除密码或另存为 .pptx 后重试。'
    }
  }
  if (!isZipSignature(bytes)) {
    return {
      ok: false,
      errorCode: 'not_zip',
      message: '无法读取此演示文稿：文件不是有效的 ZIP/OOXML 压缩包（文件可能已损坏或格式不匹配）。'
    }
  }

  let files: Unzipped
  try {
    let entryCount = 0
    let totalUncompressedBytes = 0
    files = unzipSync(bytes, {
      filter(file) {
        entryCount += 1
        if (entryCount > MAX_ZIP_ENTRIES) {
          throw new ZipLimitExceededError(
            `演示文稿压缩包包含超过 ${MAX_ZIP_ENTRIES} 个条目，已拒绝解压以防止异常资源占用。`
          )
        }
        if (file.originalSize > MAX_ZIP_ENTRY_BYTES) {
          const mb = (file.originalSize / (1024 * 1024)).toFixed(1)
          throw new ZipLimitExceededError(
            `演示文稿压缩包内单个条目解压体积为 ${mb} MB，超过安全上限 32 MB。`
          )
        }
        totalUncompressedBytes += file.originalSize
        if (totalUncompressedBytes > MAX_ZIP_TOTAL_BYTES) {
          const mb = (totalUncompressedBytes / (1024 * 1024)).toFixed(1)
          throw new ZipLimitExceededError(
            `演示文稿压缩包总解压体积为 ${mb} MB，超过安全上限 128 MB。`
          )
        }
        return true
      }
    })
  } catch (error) {
    if (error instanceof ZipLimitExceededError) {
      return {
        ok: false,
        errorCode: 'too_large',
        message: error.message
      }
    }
    const detail = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      errorCode: 'not_zip',
      message: `无法解压演示文稿压缩包：${detail}`
    }
  }

  let actualTotalBytes = 0
  for (const entry of Object.values(files)) {
    if (entry.byteLength > MAX_ZIP_ENTRY_BYTES) {
      const mb = (entry.byteLength / (1024 * 1024)).toFixed(1)
      return {
        ok: false,
        errorCode: 'too_large',
        message: `演示文稿压缩包内单个条目实际解压体积为 ${mb} MB，超过安全上限 32 MB。`
      }
    }
    actualTotalBytes += entry.byteLength
    if (actualTotalBytes > MAX_ZIP_TOTAL_BYTES) {
      const mb = (actualTotalBytes / (1024 * 1024)).toFixed(1)
      return {
        ok: false,
        errorCode: 'too_large',
        message: `演示文稿压缩包实际总解压体积为 ${mb} MB，超过安全上限 128 MB。`
      }
    }
  }

  if (files.EncryptedPackage || files.EncryptionInfo) {
    return {
      ok: false,
      errorCode: 'encrypted',
      message: '此演示文稿受密码保护（EncryptedPackage），暂不支持直接预览；请解除密码后重试。'
    }
  }

  return { ok: true, files }
}
