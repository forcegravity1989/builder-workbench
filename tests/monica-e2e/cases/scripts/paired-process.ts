import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { promisify } from 'node:util'
import { test } from '@playwright/test'
import { build } from 'esbuild'

export async function visitor(
  entry: 'paired-visitor-check' | 'paired-address-check' = 'paired-visitor-check'
) {
  const root = test.info().outputPath(entry)
  await mkdir(root, { recursive: true })
  const script = test.info().outputPath(`${entry}.cjs`)
  await build({
    entryPoints: [`tests/monica-e2e/cases/scripts/${entry}.ts`],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    outfile: script
  })
  return async (phase: string, prior = '') => {
    const { stdout } = await promisify(execFile)(process.execPath, [script, root, phase, prior], {
      windowsHide: true,
      timeout: 60000,
      env: {
        ...process.env,
        HOME: root,
        USERPROFILE: root,
        APPDATA: root,
        LOCALAPPDATA: root,
        XDG_DATA_HOME: root
      }
    })
    return stdout.trim()
  }
}
