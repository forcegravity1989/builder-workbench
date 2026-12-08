export type GroupSpaceFolder = { id: string; name: string }
export type GroupSpaceFile = { id: string; name: string; size: number }

const SAFE_FILE_NAME = /^[^/\\:\0]{1,255}$/

export function isGroupSpaceFileName(name: string): boolean {
  return name !== '.' && name !== '..' && SAFE_FILE_NAME.test(name)
}

/** Release folders in the group space are named `v` plus the GitHub manifest version. */
export function groupSpaceVersionFolderName(version: string): string {
  return `v${version}`
}

/** `monica-windows-setup.exe` for 1.3.0 is also published as `monica-windows-setup-1.3.0.exe`. */
export function versionedInstallerName(assetName: string, version: string): string | null {
  const extension = assetName.lastIndexOf('.')
  if (extension <= 0) {
    return null
  }
  return `${assetName.slice(0, extension)}-${version}${assetName.slice(extension)}`
}

export function installerAssetName(url: string): string | null {
  try {
    const name = new URL(url).pathname.split('/').pop() ?? ''
    return isGroupSpaceFileName(name) ? name : null
  } catch {
    return null
  }
}

export function selectGroupSpaceVersionFolder(
  folders: readonly GroupSpaceFolder[],
  version: string
): GroupSpaceFolder | null {
  const name = groupSpaceVersionFolderName(version)
  return folders.find((folder) => folder.name === name) ?? null
}

/**
 * Same bytes as the GitHub asset: exact asset name, or the versioned name used
 * when the group copy is not renamed to the release asset. Size must already match.
 */
export function selectGroupSpaceInstaller(
  files: readonly GroupSpaceFile[],
  assetName: string,
  version: string,
  expectedSize: number
): GroupSpaceFile | null {
  const versioned = versionedInstallerName(assetName, version)
  const matches = files.filter(
    (file) =>
      file.size === expectedSize &&
      isGroupSpaceFileName(file.name) &&
      Number.isSafeInteger(file.size)
  )
  return (
    matches.find((file) => file.name === assetName) ??
    (versioned === null ? undefined : matches.find((file) => file.name === versioned)) ??
    null
  )
}
