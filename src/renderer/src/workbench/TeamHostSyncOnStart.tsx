import { useEffect } from 'react'
import { shouldRunStartupTeamHostSync, syncTeamHosts } from './team-hosts'
import { preloadTeamDirectories } from './use-team-directory-snapshots'

const STARTUP_SYNC_DELAY_MS = 3000

/** Pulls teammates' hosts into the remote host list once after launch, without blocking startup. */
export function TeamHostSyncOnStart(): null {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!shouldRunStartupTeamHostSync()) {
        return
      }
      preloadTeamDirectories()
      void syncTeamHosts()
        .then((result) => {
          if (result && result.added + result.updated > 0) {
            preloadTeamDirectories()
          }
        })
        .catch(() => undefined)
    }, STARTUP_SYNC_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])
  return null
}
