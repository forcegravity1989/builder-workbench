import { extname, sep } from 'node:path'
import { checkVolume } from '../../../filesystem/local-volume-check'
import { orcadDataRootIsOnLocalDisk } from '../../../orcad/instance-lock/orcad-data-root-locality'
import {
  classifyDriveLetters,
  driveLetterClassifiedAt
} from '../../../wsl/filesystem/drive-letter-kinds'

const extensions: ReadonlyMap<string, readonly string[]> = new Map([
  ['stylesheet', ['.css']],
  ['script', ['.js', '.mjs']],
  ['font', ['.woff', '.woff2', '.ttf', '.otf']],
  ['image', ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp']],
  ['media', ['.mp3', '.wav', '.ogg', '.opus', '.m4a', '.mp4', '.webm', '.mov', '.ogv']]
])

export async function isLocalDiskPath(path: string): Promise<boolean> {
  if (process.platform !== 'win32') {
    if (process.platform === 'darwin') {
      const verdict = await checkVolume(path)
      return verdict === 'ok' || verdict === 'volume-type'
    }
    return orcadDataRootIsOnLocalDisk(path)
  }
  if (!/^[a-z]:\\/i.test(path) || path.slice(2).includes(':')) {
    return false
  }
  const letter = path.charAt(0).toUpperCase()
  // The existing drive classifier excludes the system drive C.
  if (letter === 'C') {
    return true
  }
  const [drive] = await classifyDriveLetters([letter], undefined, 5000)
  const at = driveLetterClassifiedAt(letter)
  return drive?.share === null && at !== undefined && Date.now() - at < 5000
}

// Check both the link and its destination. An image request alone does not make a file an image.
export function matchesLocalAsset(path: string, resourceType: string): boolean {
  return (
    extensions.get(resourceType)?.includes(extname(path).toLowerCase()) === true &&
    !path.split(sep).some((part) => part.startsWith('.') && part !== '.worktrees')
  )
}
