import { mkdir, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { build } from 'esbuild'

const mode = process.argv[2]
if (process.argv.length > 3 || (mode && !['--damaged-prefix', '--corrupt-range'].includes(mode))) {
  throw new Error('Choose one download scenario: --damaged-prefix or --corrupt-range, or omit both')
}
const require = createRequire(import.meta.url)
const outputDir = resolve('test-results/workbench-update-download')
await mkdir(outputDir, { recursive: true })
const entry = resolve(outputDir, 'main.cjs')
await build({
  entryPoints: ['tests/e2e/fixtures/workbench-update-download-main.ts'],
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', 'electron-updater']
})
const environment = {
  ...process.env,
  WORKBENCH_UPDATE_DAMAGED_PREFIX: mode === '--damaged-prefix' ? '1' : '0',
  WORKBENCH_UPDATE_CORRUPT_RANGE: mode === '--corrupt-range' ? '1' : '0',
  WORKBENCH_UPDATE_EVIDENCE_DIR: await mkdtemp(resolve(outputDir, 'run-'))
}
delete environment.ELECTRON_RUN_AS_NODE
const child = spawn(require('electron'), [entry, '--disable-gpu'], {
  env: environment,
  stdio: 'inherit',
  windowsHide: true
})
child.once('error', (error) => {
  console.error(error)
  process.exitCode = 1
})
child.once('exit', (code) => {
  process.exitCode = code ?? 1
})
