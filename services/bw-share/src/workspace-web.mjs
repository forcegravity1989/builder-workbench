import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ShareError } from './errors.mjs'
import { writeHeaders } from './http-headers.mjs'

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2'
}

/**
 * @param {string} pathname
 * @returns {boolean}
 */
export function isWorkspaceWebPath(pathname) {
  return pathname === '/workspace-web' || pathname.startsWith('/workspace-web/')
}

/**
 * Serves the Orca web client copied to this machine. Nginx only reaches this process, so the
 * files cannot be read from another host's disk.
 *
 * @param {string} root
 * @param {string} pathname
 * @param {string} method
 * @param {import('node:http').ServerResponse} response
 */
export async function serveWorkspaceWeb(root, pathname, method, response) {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new ShareError(405, 'method_not_allowed', 'Use GET, HEAD.', { allow: 'GET, HEAD' })
  }
  const relative = relativePath(pathname)
  const rootResolved = path.resolve(root)
  const file = path.resolve(rootResolved, relative)
  if (file !== rootResolved && !file.startsWith(`${rootResolved}${path.sep}`)) {
    throw new ShareError(404, 'not_found', 'Workspace web client file not found.')
  }
  let info
  try {
    info = await stat(file)
  } catch (error) {
    if (error && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      throw new ShareError(404, 'not_found', 'Workspace web client file not found.')
    }
    throw error
  }
  if (!info.isFile()) {
    throw new ShareError(404, 'not_found', 'Workspace web client file not found.')
  }
  writeHeaders(response, 200, {
    'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': String(info.size),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'no-referrer',
    'cache-control': /^assets\/[^/]+-[\w-]{8}\.[^/]+$/.test(relative)
      ? 'public, max-age=31536000, immutable'
      : 'no-cache'
  })
  if (method === 'HEAD') {
    response.end()
    return
  }
  await pipeline(createReadStream(file), response)
}

/**
 * @param {string} pathname
 */
function relativePath(pathname) {
  const relative = pathname.slice('/workspace-web'.length).replace(/^\/+/, '') || 'web-index.html'
  if (
    relative.includes('\0') ||
    relative.includes('\\') ||
    relative.split('/').includes('..') ||
    relative.split('/').includes('.')
  ) {
    throw new ShareError(404, 'not_found', 'Workspace web client file not found.')
  }
  return relative
}
