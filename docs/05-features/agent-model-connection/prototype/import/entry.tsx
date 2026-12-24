import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import Settings from '@/components/settings/Settings'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { installReviewHost, isScenario, resetReview, scenarios, type Scenario } from './review-data'
import './review.css'

installReviewHost()
await setRendererUiLanguage('zh')

function openAccounts() {
  const app = useAppStore.getState()
  app.openSettingsTarget({ pane: 'accounts', repoId: null })
  app.openSettingsPage()
}

openAccounts()

function Review() {
  const [scenario, setScenario] = useState<Scenario>('normal')
  const [dark, setDark] = useState(false)
  const settingsOpen = useAppStore((state) => state.activeView === 'settings')

  function reset(next: Scenario) {
    toast.dismiss()
    resetReview(next)
    setScenario(next)
    openAccounts()
  }

  return (
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <main className="mx-auto flex h-dvh max-w-[1440px] flex-col gap-3 p-3 sm:p-5">
          <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-sm font-semibold">导入模型提供商 · 评审原型</h1>
            <label className="flex items-center gap-2 text-xs">
              演示场景
              <select
                className="rounded-md border border-input bg-background px-2 py-1"
                value={scenario}
                onChange={(event) => {
                  const next = event.target.value
                  if (isScenario(next)) {
                    reset(next)
                  }
                }}
              >
                {Object.entries(scenarios).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <Button size="xs" variant="outline" onClick={() => reset(scenario)}>
              重置
            </Button>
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
            <details className="basis-full text-xs text-muted-foreground">
              <summary>评审说明</summary>
              <p className="mt-2">
                基线 73d47eacae。真实 Monica 设置页、列表、编辑器、导入控件和主题。CC Switch
                可试修改新增名称与选择更新目标；Magpie
                可一次导入拆开的密钥配置，并看到重名自动加后缀；OpenCode
                可试保存空模型。所有数据保存在内存中，不读本机配置或访问模型及账户服务。评审范围是本机提供商页面；不加载工作区、终端或原生窗口边框。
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
