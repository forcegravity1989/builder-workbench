import { realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, parse, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isLocalDiskPath, matchesLocalAsset } from './local-html-assets'

export type BrowserFileWebRequest = {
  url: string
  resourceType?: string
  pageUrl?: string
  /**
   * Unset for loads Orca or the user started, including across their redirects; a page-started
   * load keeps the page's origin across redirects.
   */
  initiatorOrigin?: string
  /** Folder of the file the user or Orca last opened in this tab; file pages may move within it. */
  localRoot?: string
}

function tryFileUrlToPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'file:') {
      return null
    }
    return fileURLToPath(parsed)
  } catch {
    return null
  }
}

function folderOf(filePath: string): string {
  // A directory listing is its own folder, not its parent.
  return filePath.endsWith(sep) ? filePath : dirname(filePath)
}

/** The folder a file URL's page lives in, or null for non-file URLs. */
export function fileUrlFolder(rawUrl: string): string | null {
  const filePath = tryFileUrlToPath(rawUrl)
  return filePath ? folderOf(filePath) : null
}

/** Path-only containment for synchronous navigation handlers; symlinks need isFileUrlInsideFolder. */
export function isFileUrlInsideFolderByPath(folder: string, rawUrl: string): boolean {
  const targetPath = tryFileUrlToPath(rawUrl)
  return targetPath !== null && isInsideDirectory(folder, targetPath)
}

/**
 * Folder a user-opened file URL roots its tab at. Decided by stat, not a trailing slash: a
 * slashless directory URL roots at the directory itself, never its parent.
 */
export async function resolveLocalRootForFileUrl(rawUrl: string): Promise<string | null> {
  const filePath = tryFileUrlToPath(rawUrl)
  if (!filePath) {
    return null
  }
  try {
    return (await stat(filePath)).isDirectory() ? filePath : dirname(filePath)
  } catch {
    return folderOf(filePath)
  }
}

/** Canonical file URL (keeping search and hash) when it stays inside folder; escaping symlinks fail. */
export async function resolveFileUrlInsideFolder(
  folder: string,
  rawUrl: string
): Promise<string | null> {
  const targetPath = tryFileUrlToPath(rawUrl)
  if (!targetPath || !isOnSameVolume(folder, targetPath)) {
    return null
  }
  try {
    const [canonicalFolder, canonicalTarget] = await Promise.all([
      realpath(folder),
      realpath(targetPath)
    ])
    if (!isInsideDirectory(canonicalFolder, canonicalTarget)) {
      return null
    }
    const canonicalUrl = pathToFileURL(canonicalTarget)
    const original = new URL(rawUrl)
    canonicalUrl.search = original.search
    canonicalUrl.hash = original.hash
    return canonicalUrl.href
  } catch {
    return null
  }
}

// Checked before realpath: resolving a UNC path on another host opens an SMB connection.
function isOnSameVolume(folder: string, targetPath: string): boolean {
  const fold = (root: string): string => (process.platform === 'win32' ? root.toLowerCase() : root)
  return fold(parse(folder).root) === fold(parse(targetPath).root)
}

// The folder itself counts as inside: a directory listing never leaves it.
function isInsideDirectory(directoryPath: string, targetPath: string): boolean {
  const rel = relative(directoryPath, targetPath)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Prevents Electron's default file:// privileges from letting a local HTML preview read
 * arbitrary host files via fetch/XHR, cross-directory frames, or disguised assets.
 */
export async function isAllowedBrowserFileRequest(
  request: BrowserFileWebRequest,
  resolveRealPath: (filePath: string) => Promise<string> = realpath
): Promise<boolean> {
  if (!/^file:/i.test(request.url)) {
    return true
  }
  const targetPath = tryFileUrlToPath(request.url)
  if (!targetPath) {
    return false
  }
  if (request.resourceType === 'mainFrame') {
    // Decided by who started it, not the URL the tab still shows while the load starts.
    if (request.initiatorOrigin === undefined) {
      return true
    }
    // Otherwise only a file page may move its top frame, within the tab's local root.
    if (request.initiatorOrigin !== 'file://') {
      return false
    }
  } else if (request.resourceType === 'xhr') {
    // Block programmatic fetch/XHR reads on file://, matching standard Chromium/Firefox/Safari behavior.
    return false
  }
  const pagePath = tryFileUrlToPath(request.pageUrl?.trim() ?? '')
  if (!pagePath) {
    return false
  }
  // Report assets may sit anywhere in the root; a symlinked page's own folder can't widen it.
  const folder = request.localRoot ?? folderOf(pagePath)
  const sameVolume = isOnSameVolume(folder, targetPath)
  const type = request.resourceType ?? ''
  try {
    const asset =
      (request.initiatorOrigin === undefined || request.initiatorOrigin === 'file://') &&
      /^\.html?$/i.test(extname(pagePath)) &&
      matchesLocalAsset(targetPath, type)
    // Avoid resolving a different drive or UNC share before checking its locality.
    if (
      !sameVolume &&
      (!asset || !(await isLocalDiskPath(pagePath)) || !(await isLocalDiskPath(targetPath)))
    ) {
      return false
    }
    const canonicalTarget = await resolveRealPath(targetPath)
    if (sameVolume && isInsideDirectory(await resolveRealPath(folder), canonicalTarget)) {
      return true
    }
    return (
      asset &&
      matchesLocalAsset(canonicalTarget, type) &&
      (await isLocalDiskPath(canonicalTarget)) &&
      (await isLocalDiskPath(await resolveRealPath(pagePath))) &&
      (process.platform !== 'win32' ||
        !sameVolume ||
        ((await isLocalDiskPath(pagePath)) && (await isLocalDiskPath(targetPath))))
    )
  } catch {
    return false
  }
}
