import { test } from '@playwright/test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import type * as Handlers from './team-access-handlers'
// Playwright's TS transform rejects a declare class in the host's transitive imports.
let loaded: typeof Handlers | undefined
export async function loadTeamAccess(): Promise<typeof Handlers> {
  if (loaded) {
    return loaded
  }
  const outfile = test.info().outputPath('handlers.cjs')
  await build({
    entryPoints: ['tests/monica-e2e/cases/scripts/team-access-handlers.ts'],
    platform: 'node',
    format: 'cjs',
    bundle: true,
    packages: 'external',
    outfile
  })
  const api: typeof Handlers = createRequire(outfile)(outfile)
  loaded = api
  return api
}
