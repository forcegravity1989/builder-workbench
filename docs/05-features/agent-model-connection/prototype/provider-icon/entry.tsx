import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import Settings from '@/components/settings/Settings'
import { getAgentModelConnectionSettingsId } from '@/components/settings/agents/agent-settings-navigation'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { installBodyOverlayAttributes } from '@/lib/overlay-interaction/body-overlay-attributes'
import { useAppStore } from '@/store'
import { notifyModelConnectionChange } from '@/workbench/agent-model-connection/model-connection-data'
import type { ModelConnectionApi } from '../../../../../src/shared/workbench/agent-model-connection'
import { installReviewHost, resetReview } from '../import/review-data'
import { previewRemoteIcon, reviewNetwork } from './review-icon-data'
import './review.css'

const disposeBodyOverlayAttributes = installBodyOverlayAttributes()
import.meta.hot?.dispose(disposeBodyOverlayAttributes)

const api = installReviewHost(['claude'])
Object.assign(api, {
  inspect: async (agent) => ({
    ok: true,
    value:
      agent === 'claude'
        ? {
            kind: 'ready',
            path: 'C:\\Demo\\.claude\\settings.json',
            version: '2.1.243',
            protocols: ['anthropic'],
            readers: [agent]
          }
        : { kind: 'unavailable', reason: 'not-installed' }
  }),
  loadProviderIcon: async (input) => ({ ok: true, value: await previewRemoteIcon(input) }),
  preview: async () => ({ ok: false, code: 'unavailable' }),
  review: async () => ({ ok: false, code: 'unavailable' })
} satisfies Pick<ModelConnectionApi, 'inspect' | 'loadProviderIcon' | 'preview' | 'review'>)

function openAccounts() {
  const app = useAppStore.getState()
  app.openSettingsTarget({ pane: 'accounts', repoId: null })
  app.openSettingsPage()
}

function openConnection() {
  const app = useAppStore.getState()
  app.openSettingsTarget({
    pane: 'agents',
    repoId: null,
    hostScope: { kind: 'local' },
    sectionId: getAgentModelConnectionSettingsId('claude')
  })
  app.openSettingsPage()
}

async function reset() {
  toast.dismiss()
  resetReview('normal')
  await api.save({
    id: '033f4f71-46e8-418d-a400-d5dd7d52c8f5',
    name: 'Open Router',
    endpoints: [
      {
        id: '89dcc44c-5f74-49af-a993-699ecb89bf35',
        protocol: 'openai-chat',
        baseUrl: 'https://api.openrouter.example/v1',
        models: ['team-chat']
      },
      {
        id: '02c61165-acaf-4268-8de3-d14526651bec',
        protocol: 'anthropic',
        baseUrl: 'https://api.northstar.example/v1',
        models: ['team-code']
      }
    ],
    catalog: [
      {
        id: 'team-chat',
        protocols: [{ protocol: 'openai-chat', enabled: true, source: 'manual' }]
      },
      { id: 'team-code', protocols: [{ protocol: 'anthropic', enabled: true, source: 'manual' }] }
    ]
  })
  notifyModelConnectionChange()
  openAccounts()
}

await setRendererUiLanguage('zh')
await reset()

function Review() {
  const [dark, setDark] = useState(false)
  const [failure, setFailure] = useState(false)
  const settingsOpen = useAppStore((state) => state.activeView === 'settings')

  return (
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <main className="mx-auto flex h-dvh max-w-[1440px] flex-col gap-3 p-3 sm:p-5">
          <header className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="原型评审工具">
            <h1 className="text-sm font-semibold">自定义提供商图标 · 评审原型</h1>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={failure}
                onCheckedChange={(next) => {
                  reviewNetwork.fail = next
                  setFailure(next)
                }}
              />
              模拟取图失败
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={dark}
                onCheckedChange={(next) => {
                  setDark(next)
                  document.documentElement.classList.toggle('dark', next)
                }}
              />
              深色
            </label>
            <Button size="xs" variant="outline" onClick={() => void reset()}>
              重置
            </Button>
            <Button size="xs" variant="outline" onClick={openConnection}>
              查看智能体选择器
            </Button>
            <details className="basis-full text-xs text-muted-foreground">
              <summary>评审说明</summary>
              <p className="mt-2 max-w-[72ch]">
                基线 0f450f0be3。真实 Monica 设置、提供商列表、编辑弹窗、菜单和 Claude Code
                提供商选择器。图标控件运行产品实现，远程图片与保存由演示接口提供。可编辑「Open
                Router」切换两个协议，或用「＋」新建。未填写当前协议的 HTTPS Base URL
                时，悬停或用方向键聚焦「自动获取网站图标」查看原因。关闭或保存编辑器后可从上方开关切换失败场景。
              </p>
              <p className="mt-1 max-w-[72ch]">
                远程取图、模型与账户均为演示；本机文件仅由你主动选择，结果留在页面内存。刷新会重置，不访问外部站点或读写
                Monica 配置。原生窗口与实际接入不在评审范围。
              </p>
            </details>
          </header>
          <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-background">
            {settingsOpen ? (
              <Settings />
            ) : (
              <div className="m-auto">
                <Button variant="outline" onClick={openAccounts}>
                  打开设置
                </Button>
              </div>
            )}
          </div>
        </main>
        <Toaster theme={dark ? 'dark' : 'light'} position="bottom-right" />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Review />)
