import { resolve } from 'node:path'
import { mergeConfig } from 'vite'
import renderer from '../../../../../config/vite.web.config.ts'

const root = import.meta.dirname
const repo = resolve(root, '../../../../..')

export default mergeConfig(renderer, {
  root,
  base: './',
  cacheDir: resolve(repo, 'node_modules/.vite/model-provider-icon-review'),
  define: { ORCA_WORKBENCH_SHELL: 'true' },
  server: { host: '127.0.0.1', port: 14385, strictPort: true, fs: { allow: [repo] } },
  optimizeDeps: { entries: ['index.html'] },
  build: {
    outDir: resolve(repo, 'out/model-provider-icon-review'),
    rollupOptions: { input: resolve(root, 'index.html') }
  }
})
