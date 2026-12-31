import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { extname } from 'node:path'

// Read JPEG segment headers by offset so even a large EXIF block need not be buffered.
async function dimensions(path, ext) {
  const file = await open(path)
  const head = Buffer.alloc(32)
  async function read(position, length) {
    if ((await file.read(head, 0, length, position)).bytesRead !== length) {
      throw new Error('truncated image')
    }
  }
  try {
    if (ext === '.png') {
      await read(0, 24)
      if (head.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452') {
        return [head.readUInt32BE(16), head.readUInt32BE(20)]
      }
    } else if (ext === '.gif') {
      await read(0, 10)
      if (/^GIF8[79]a$/.test(head.toString('latin1', 0, 6))) {
        return [head.readUInt16LE(6), head.readUInt16LE(8)]
      }
    } else if (ext === '.bmp') {
      await read(0, 26)
      if (head.toString('latin1', 0, 2) === 'BM') {
        const dibSize = head.readUInt32LE(14)
        if (dibSize === 12) {
          return [head.readUInt16LE(18), head.readUInt16LE(20)]
        }
        // Windows allows a negative height for a top-down bitmap.
        if (dibSize >= 40) {
          return [head.readInt32LE(18), Math.abs(head.readInt32LE(22))]
        }
      }
    } else if (ext === '.webp') {
      await read(0, 30)
      if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') {
        const chunk = head.toString('latin1', 12, 16)
        if (chunk === 'VP8X') {
          return [1 + head.readUIntLE(24, 3), 1 + head.readUIntLE(27, 3)]
        }
        if (chunk === 'VP8L' && head[20] === 0x2f) {
          const packed = head.readUInt32LE(21)
          return [1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff)]
        }
        if (chunk === 'VP8 ' && head.readUIntLE(23, 3) === 0x2a019d) {
          return [head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff]
        }
      }
    } else {
      await read(0, 2)
      if (head.readUInt16BE(0) !== 0xffd8) {
        throw new Error('invalid JPEG')
      }
      let pos = 2
      for (;;) {
        await read(pos, 4)
        const marker = head[1]
        if (head[0] !== 0xff || marker === 0xda || marker === 0xd9) {
          break
        }
        if (marker === 0xff) {
          pos++
          continue
        }
        const length = head.readUInt16BE(2)
        if (length < 2) {
          break
        }
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          if (length < 8) {
            break
          }
          await read(pos, 9)
          return [head.readUInt16BE(7), head.readUInt16BE(5)]
        }
        pos += 2 + length
      }
    }
    throw new Error('invalid image')
  } finally {
    await file.close()
  }
}

export async function describe(path, name, options) {
  const { size } = await stat(path)
  if (!size || size > 999999999999) {
    throw new Error('unsupported size')
  }
  const ext = extname(name).toLowerCase()
  let kind = 'File'
  let width = ''
  let height = ''
  let seconds = '0'
  if (options.video !== undefined) {
    const fields = options.video.split(',')
    if (
      options['as-file'] ||
      fields.length !== 3 ||
      fields.some((n) => !/^[1-9]\d{0,8}$/.test(n))
    ) {
      throw new Error('expected seconds,width,height')
    }
    ;[seconds, width, height] = fields
    kind = 'Video'
  } else if (
    !options['as-file'] &&
    ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'].includes(ext)
  ) {
    ;[width, height] = await dimensions(path, ext)
    if (width <= 0 || height <= 0) {
      throw new Error('invalid dimensions')
    }
    kind = 'Img'
  }
  if (options.caption !== undefined && !options.mention && kind !== 'Img') {
    throw new Error('caption requires image or mention')
  }
  const hash = createHash('md5')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return { name, size, kind, width, height, seconds, md5: hash.digest('hex') }
}

export function attachment(media, share) {
  const { name, kind, size, seconds, width, height, md5 } = media
  const extra = kind === 'Video' ? '|solidType:0|;;;' : ''
  return `/:um_begin{${share.link}|${kind}|${size}|${name}|${seconds}|${width};${height};${share.code}|isOriginalImg:0;md5:${md5};isCrossInstance:0;emotionId:;objectId:;cdnUrl:${extra}}/:um_end`
}
