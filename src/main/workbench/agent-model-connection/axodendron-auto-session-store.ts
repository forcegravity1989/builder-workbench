import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDefinitiveAbsence } from '../../../shared/errors/definitive-filesystem-absence'
import { writeFileAtomically } from '../../filesystem/atomic-file-publication'
import { getOrcaProfileDirectory } from '../../orca-profiles/profile-storage-paths'

function settingsPath(profileId: string): string {
  return join(getOrcaProfileDirectory(profileId), 'axodendron-account-session.json')
}

export function isAxodendronAutoSignInSuppressed(profileId: string): boolean {
  try {
    const settings: unknown = JSON.parse(readFileSync(settingsPath(profileId), 'utf8'))
    return (
      !settings ||
      typeof settings !== 'object' ||
      !('suppressed' in settings) ||
      settings.suppressed !== false
    )
  } catch (error) {
    return !isDefinitiveAbsence(error)
  }
}

export function setAxodendronAutoSignInSuppressed(profileId: string, suppressed: boolean): void {
  if (suppressed || isAxodendronAutoSignInSuppressed(profileId)) {
    writeFileAtomically(settingsPath(profileId), JSON.stringify({ suppressed }))
  }
}
