import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { mergeConfig } from 'vite'
import renderer from '../../../../../config/vite.web.config.ts'

const root = import.meta.dirname
const repo = resolve(root, '../../../../..')
const reviewPanel = 'monica-model-connection-review-panel'

export default mergeConfig(renderer, {
  root,
  base: './',
  cacheDir: resolve(repo, 'node_modules/.vite/model-connection-review'),
  define: { ORCA_WORKBENCH_SHELL: 'true' },
  plugins: [
    {
      name: 'model-connection-review-slot',
      enforce: 'pre',
      resolveId(id) {
        return id === reviewPanel ? resolve(root, 'ReviewConnectionPanel.tsx') : null
      },
      async load(id) {
        if (
          !id
            .replaceAll('\\', '/')
            .endsWith('/settings/agents/launch/AgentLaunchSettingsCatalog.tsx')
        ) {
          return null
        }
        const code = await readFile(id, 'utf8')
        const existingPanel = '@/workbench/agent-model-connection/AgentModelConnection'
        const existingEligibility = 'modelConnectionAgentForSettings(agent.id, local?.settings)'
        if (!code.includes(existingPanel) || !code.includes(existingEligibility)) {
          this.error('The production model-connection slot changed; update the review adapter.')
        }
        return code
          .replace(existingPanel, reviewPanel)
          .replace(
            existingEligibility,
            `(['copilot', 'grok'].includes(agent.id) && local ? agent.id : ${existingEligibility})`
          )
      }
    }
  ],
  server: { host: '127.0.0.1', port: 14384, strictPort: true, fs: { allow: [repo] } },
  optimizeDeps: { entries: ['index.html'] },
  build: {
    outDir: resolve(repo, 'out/model-connection-review'),
    rollupOptions: { input: resolve(root, 'index.html') }
  }
})
