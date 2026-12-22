import { revise, menu } from './review.mjs'
const revision = process.argv.includes('--review')
import { extend, review } from './extend.mjs'
const next = process.argv.includes('--next')
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
const src = resolve('../../../../src/renderer/src')
const mocks =
  /^(?:@\/store(?:\/index)?|.*\/(?:use-onboarding-flow|use-onboarding-language-offer|LanguagePickerDialog|windows-terminal-capabilities|use-translate|i18n|use-ui-language-revision|plugin-themes|app-keyboard-router|telemetry|notification-test-delivery|cli-install-action|use-local-cli-scope|OnboardingInlineCommandTerminal|linear-api-key-dialog|app-http-link-open))$/
const result = await build({
  logLevel: 'error',
  configFile: false,
  root: resolve('../../../..'),
  base: './',
  plugins: [
    {
      name: 'preview',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('/store/actions') || /\/store(\/index)?$/.test(id) || mocks.test(id)) {
          return resolve('host.jsx')
        }
      },
      load(id) {
        if ((next || revision) && id.endsWith('/onboarding/OnboardingFlow.tsx')) {
          return (revision ? revise : extend)(readFileSync(id, 'utf8'))
        }
        if (id.endsWith('/assets/main.css')) {
          return readFileSync(id, 'utf8')
            .replace(/@import '(?!tailwindcss|tw-animate-css|.*scrollbar-sleek).*';/g, '')
            .replace(
              /@import 'tailwindcss';/,
              "@import 'tailwindcss' source(none);\n@source '../components/onboarding';\n@source '../components/ui';\n@source '../components/settings/form-controls';\n@source '../components/agent/icons';\n@source '../components/integrations/presentation';"
            )
        }
        if (id.endsWith('/locales/zh.json')) {
          const z = JSON.parse(readFileSync(id))
          delete z.bots
          for (const branch of [z, z.auto]) {
            const group = branch.components
            for (const key in group) {
              if (
                ![
                  'onboarding',
                  'agent',
                  'ui',
                  'notifications',
                  'notification',
                  'integrations',
                  'settings',
                  'nativeChat',
                  'native-chat',
                  'feature'
                ].includes(key)
              ) {
                delete group[key]
              }
            }
          }
          return JSON.stringify(z)
        }
      }
    },
    tailwind()
  ],
  resolve: { alias: { '@': src } },
  define: { ORCA_WORKBENCH_SHELL: 'true' },
  esbuild: { jsx: 'automatic' },
  build: {
    write: false,
    assetsInlineLimit: 3000000,
    rollupOptions: { input: resolve('demo.jsx'), output: { codeSplitting: false } }
  }
})
const js = result.output.find((x) => x.type === 'chunk').code
// The preview has no live terminal and uses no Nerd Font glyphs.
function previewStyles(css) {
  return css.replace(/@font-face\s*\{[^}]*Orca Nerd Font Symbols[^}]*\}/g, '')
}
const css = result.output
  .filter((x) => x.fileName.endsWith('.css'))
  .map((x) => x.source)
  .join('')
writeFileSync(
  revision ? 'review.html' : next ? 'next.html' : 'index.html',
  (revision ? menu : next ? review : (html) => html)(readFileSync('shell.html', 'utf8'))
    .replace('/*css*/', () => previewStyles(css))
    .replace('/*demo*/', () => js.replaceAll('\n  \n', '\n\n').replaceAll('</script', '<\\/script'))
)
