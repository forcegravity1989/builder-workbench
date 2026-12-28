import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const source = import.meta.dirname
const root = resolve(source, '..')
const repo = resolve(source, '../../../..')
const store = resolve(source, 'review-store.ts')

export default defineConfig({
  root,
  tsconfig: resolve(repo, 'config/tsconfig.web.json'),
  cacheDir: resolve(repo, 'node_modules/.vite/internal-accounts-prototype'),
  plugins: [react(), tailwindcss()],
  define: { ORCA_WORKBENCH_SHELL: 'true' },
  server: { host: '127.0.0.1', port: 14382, strictPort: true, fs: { allow: [repo] } },
  resolve: {
    alias: [
      { find: /^(?:@\/|(?:\.\.\/)+)store(?:\/(?:index|actions))?$/, replacement: store },
      { find: '@', replacement: resolve(repo, 'src/renderer/src') }
    ]
  },
  build: {
    outDir: resolve(repo, 'out/internal-accounts-prototype'),
    rollupOptions: { input: resolve(root, 'prototype.html') }
  }
})
