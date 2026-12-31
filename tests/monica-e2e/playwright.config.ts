import { defineConfig } from '@playwright/test'
import path from 'node:path'
// A Git hook can redirect even 'git -C temporary-directory' into the caller's repository.
// Refuse before Orca global setup, project seeding or either Electron process writes anything.
if (
  Object.keys(process.env).some((key) =>
    /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|QUARANTINE_PATH)$/i.test(
      key
    )
  )
) {
  throw new Error('检测到外部 Git 仓库路径，请在独立终端启动真机测试。')
}

// Playwright reloads this config in each worker. Keep attachments beside the runner's reports.
if (!process.env.TEST_WORKER_INDEX) {
  process.env.MONICA_E2E_RUN_ID = String(Date.now())
}
if (!process.env.MONICA_E2E_RUN_ID || !/^\d{13}$/.test(process.env.MONICA_E2E_RUN_ID)) {
  throw new Error('运行编号无效')
}
const out = path.resolve('.bw/runtime/verification/monica-e2e', process.env.MONICA_E2E_RUN_ID)
export default defineConfig({
  testDir: './cases',
  testMatch: '**/*.spec.ts',
  // The common inventory lists both routes. Desktop execution must never start rule checks.
  testIgnore: process.argv.includes('--list')
    ? []
    : ['**/cases/scripts/**', '**/cases/isolated/**'],
  globalSetup: '../e2e/global-setup.ts',
  globalTeardown: '../e2e/global-teardown.ts',
  forbidOnly: true,
  workers: 1,
  retries: 0,
  use: { trace: 'retain-on-failure' },
  timeout: 90000,
  expect: { timeout: 8000 },
  outputDir: path.join(out, 'results'),
  reporter: process.argv.includes('--list')
    ? [['list']]
    : [
        ['list'],
        ['./reporters/review.ts', { out }],
        ['html', { outputFolder: path.join(out, 'playwright-report'), open: 'never' }],
        ['json', { outputFile: path.join(out, 'results.json') }]
      ]
})
