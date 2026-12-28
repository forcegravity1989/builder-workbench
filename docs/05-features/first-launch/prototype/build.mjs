const optimized = process.argv.includes('--optimized')
function scenarios(html) {
  return html.replace('现状原型', '优化评审稿').replace(
    /<aside>[\s\S]*?<\/aside>/,
    `<aside>
<strong>首屏引导 · Windows 评审稿</strong>
<p>复用当前向导与项目墙组件，尚未校准真机。账户、扫码、安装、通知、文件均为模拟。请勿输入真实凭据。切换场景或刷新重置。</p>
<a href="?">从头体验 · 本机已有智能体</a>
<a href="?page=w3">W3 登录</a>
<a href="?page=agents">智能体 · 本机已安装</a>
<a href="?page=agents&none&w3">智能体 · 本机未安装（W3 已登录）</a>
<a href='?page=agents&unconfigured&w3'>Claude Code 待配置（W3 已登录）</a>
<a href="?page=agents&cli">仅有终端智能体</a>
<a href="?page=apps">集成 · CMD 登录与扫码</a>
<a href="?page=apps&fail">安装超时与扫码过期</a>
<a href="?page=theme">选择外观</a>
<a href="?page=sound">设置通知</a>
<a href="?page=projects">添加个人或团队项目</a>
<a href="?page=team&connected">连接团队 · 选择群聊</a>
<a href="?page=team">团队缺少登录</a>
<a href="?page=team&denied">首次绑定失败</a>
<a href="?page=team&sync">绑定成功后同步失败</a>
<a href="?page=desk">无项目示例</a>
<a href="?page=desk&git">工作树与会话恢复</a>
</aside>`
  )
}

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
        // 原型复用设置页组件，登录和命令执行留在模拟宿主。
        if (optimized && id.endsWith('/integrations/WorkbenchIntegrationsPane.tsx')) {
          const source = readFileSync(id, 'utf8')
          return source
            .slice(source.indexOf('import { useTranslate'))
            .replace(
              /<section\b[^>]*>(?:(?!<\/section>)[\s\S])*?<CloudBuildIntegrationCard \/>[\s\S]*?<\/section>/,
              ''
            )
            .replace('WorkbenchIntegrationsPane()', 'WorkbenchIntegrationsPane({ renderCard })')
            .replace(/<(GitHub|CodeHub|WeLink)IntegrationCard \/>/g, "{renderCard('$1')}")
            .replace(/<p className="text-xs text-muted-foreground">[\s\S]*?<\/p>/g, '')
        }
        if ((next || revision) && id.endsWith('/onboarding/OnboardingFlow.tsx')) {
          return (revision ? revise : extend)(readFileSync(id, 'utf8'))
        }
        if (id.endsWith('/assets/main.css')) {
          return (
            readFileSync(id, 'utf8') +
            (optimized
              ? "\n@source '../workbench/Team*.tsx'; @source '../../../../docs/05-features/first-launch/prototype/W3PreviewCards.tsx'; @source '../components/settings/accounts'; @source '../components/settings/integrations'; @source '../components/sidebar/project-admission'; @source '../components/settings/section-layout'; @source '../../../../docs/05-features/first-launch/prototype/optimized.jsx';"
              : '')
          )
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
                  ...(optimized ? ['sidebar'] : []),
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
    rollupOptions: {
      input: resolve(optimized ? 'optimized.jsx' : 'demo.jsx'),
      output: { codeSplitting: false }
    }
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
  optimized ? 'optimized.html' : revision ? 'review.html' : next ? 'next.html' : 'index.html',
  (optimized ? scenarios : revision ? menu : next ? review : (html) => html)(
    readFileSync('shell.html', 'utf8')
  )
    .replace('/*css*/', () => previewStyles(css))
    .replace('/*demo*/', () => js.replaceAll('\n  \n', '\n\n').replaceAll('</script', '<\\/script'))
)
