import { defineConfig } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  testMatch: '**/cases/scripts/**/*.spec.ts',
  testIgnore: [],
  globalSetup: undefined,
  globalTeardown: undefined,
  use: { trace: 'off' }
})
