import { defineConfig } from '@playwright/test'
import base from './script.config'

// An installer can change persistent OS state. Never include these cases in either default run.
const id = process.env.MONICA_E2E_CASE
if (
  process.platform !== 'win32' ||
  process.env.MONICA_E2E_INSTALLED !== '1' ||
  !id ||
  !/^M(?:\d{3}|\d{30})-\d{2,}$/.test(id)
) {
  throw new Error('请在隔离 Windows 测试机显式选择单条安装用例')
}
export default defineConfig({
  ...base,
  testMatch: '**/cases/isolated/**/*.spec.ts',
  grep: new RegExp(`\\b${id} · `),
  timeout: 600000,
  workers: 1,
  retries: 0
})
