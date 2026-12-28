import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import Settings from '@/components/settings/Settings'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { getAgentModelConnectionSettingsId } from '@/components/settings/agents/agent-settings-navigation'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { notifyModelConnectionChange } from '@/workbench/agent-model-connection/model-connection-data'
import { installReviewHost, resetReview } from '../import/review-data'
import { ReviewContext } from './review-context'
import {
  agents,
  choiceKey,
  defaultModel,
  fixtureProviders,
  nativeFiles,
  type Draft,
  type ReviewAgent,
  type Saved
} from './review-fixtures'
import './review.css'

const scenarios = {
  legacy: { label: '旧版 Claude 启动迁移', agent: 'claude' },
  'legacy-failed': { label: 'Claude 启动迁移失败', agent: 'claude' },
  first: { label: '首次接入 Claude', agent: 'claude' },
  copilot: { label: 'Copilot CLI 模型列表', agent: 'copilot' },
  grok: { label: 'Grok Build 模型列表', agent: 'grok' },
  opencode: { label: 'OpenCode 1.x 模型列表', agent: 'opencode' },
  opencode2: { label: 'OpenCode 2.x 已接入（首次选择名单）', agent: 'opencode2' },
  dsh: { label: 'DeepSeek Harness 只读预览', agent: 'dsh' }
} satisfies Record<string, { label: string; agent: ReviewAgent }>
type Scenario = keyof typeof scenarios

function isScenario(value: string): value is Scenario {
  return Object.hasOwn(scenarios, value)
}

const reviewApi = installReviewHost([...agents])
await setRendererUiLanguage('zh')

function openAgent(agent: ReviewAgent) {
  const app = useAppStore.getState()
  app.openSettingsTarget({
    pane: 'agents',
    repoId: null,
    hostScope: { kind: 'local' },
    sectionId: getAgentModelConnectionSettingsId(agent)
  })
  app.openSettingsPage()
}

async function seed(scenario: Scenario): Promise<Record<string, Saved>> {
  resetReview('normal')
  const results = await Promise.all(fixtureProviders.map((provider) => reviewApi.save(provider)))
  notifyModelConnectionChange()
  const first = results[0]
  if (!first.ok) {
    return {}
  }
  const provider = first.value
  if (scenario === 'opencode2') {
    const endpoint = provider.endpoints.find(({ protocol }) => protocol === 'openai-chat')
    if (!endpoint) {
      return {}
    }
    const model = 'team-coder'
    const key = choiceKey(endpoint, model)
    const draft: Draft = {
      providerId: provider.id,
      modelKey: key,
      mappings: { small: 'team-fast' },
      models: []
    }
    return {
      opencode: {
        draft,
        managesKey: true,
        files: nativeFiles('opencode2', { provider, choice: { endpoint, model, key }, draft })
      }
    }
  }
  if (scenario !== 'legacy' && scenario !== 'legacy-failed') {
    return {}
  }
  const endpoint = provider.endpoints.find(({ protocol }) => protocol === 'anthropic')!
  const model = 'team-coder'
  const key = choiceKey(endpoint, model)
  const draft: Draft = {
    providerId: provider.id,
    modelKey: key,
    mappings: {
      haiku: 'team-fast',
      sonnet: defaultModel,
      opus: 'team-reasoner',
      fable: 'team-reasoner'
    },
    models: [...endpoint.models]
  }
  const selection = { provider, choice: { endpoint, model, key }, draft }
  const oldFiles = nativeFiles('claude', { ...selection, legacy: true })
  return {
    claude: {
      draft,
      managesKey: true,
      files: scenario === 'legacy-failed' ? oldFiles : nativeFiles('claude', selection)
    }
  }
}

const requested = new URLSearchParams(location.search).get('scenario') ?? ''
const initial = isScenario(requested) ? requested : 'legacy'
const initialSaved = await seed(initial)
openAgent(scenarios[initial].agent)

function Review() {
  const [scenario, setScenario] = useState(initial)
  const [saved, setSaved] = useState(initialSaved)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [failWrites, setFailWrites] = useState(false)
  const [dark, setDark] = useState(false)
  const [added, setAdded] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [run, setRun] = useState(0)
  const settingsOpen = useAppStore((state) => state.activeView === 'settings')

  useEffect(() => {
    if (scenario === 'legacy-failed') {
      toast.error('未能更新旧版接入。已保留上次保存的配置。', { id: 'startup-migration-failed' })
    }
  }, [run, scenario])

  async function reset(next: Scenario) {
    toast.dismiss()
    setResetting(true)
    setSaved(await seed(next))
    setDrafts({})
    setFailWrites(false)
    setAdded(false)
    setScenario(next)
    setRun((count) => count + 1)
    setResetting(false)
    openAgent(scenarios[next].agent)
  }

  async function addModel() {
    const current = await reviewApi.list()
    if (!current.ok) {
      return
    }
    const provider = current.value.providers.find(({ id }) => id === fixtureProviders[0].id)
    if (!provider) {
      return
    }
    const id = 'team-new-model'
    const result = await reviewApi.save({
      id: provider.id,
      name: provider.name,
      expectedRevision: provider.revision,
      endpoints: provider.endpoints.map((endpoint) => ({
        ...endpoint,
        models: [...endpoint.models, id]
      })),
      catalog: [
        ...(provider.catalog ?? []),
        {
          id,
          protocols: provider.endpoints.map(({ protocol }) => ({
            protocol,
            source: 'manual',
            enabled: true
          }))
        }
      ]
    })
    if (result.ok) {
      setAdded(true)
      notifyModelConnectionChange()
    }
  }

  const openCodeFormat = scenario === 'opencode2' ? 'v2' : 'v1'
  const context = useMemo(
    () => ({ saved, drafts, setSaved, setDrafts, failWrites, openCodeFormat }),
    [saved, drafts, failWrites, openCodeFormat]
  )
  return (
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <ReviewContext.Provider value={context}>
          <main className="mx-auto flex h-dvh max-w-[1440px] flex-col gap-3 p-3 sm:p-5">
            <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h1 className="text-sm font-semibold">智能体模型接入 · 评审原型</h1>
              <div className="flex items-center gap-2">
                <Label htmlFor="review-scenario">演示场景</Label>
                <Select
                  value={scenario}
                  onValueChange={(next) => {
                    if (isScenario(next)) {
                      void reset(next)
                    }
                  }}
                  disabled={resetting}
                >
                  <SelectTrigger id="review-scenario" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(scenarios).map(([id, item]) => (
                      <SelectItem key={id} value={id}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={resetting}
                onClick={() => void reset(scenario)}
              >
                重置
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={resetting || added}
                onClick={() => void addModel()}
              >
                目录新增模型
              </Button>
              <div className="flex items-center gap-2">
                <Switch id="review-failure" checked={failWrites} onCheckedChange={setFailWrites} />
                <Label htmlFor="review-failure">模拟写入失败</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="review-theme"
                  checked={dark}
                  onCheckedChange={(next) => {
                    setDark(next)
                    document.documentElement.classList.toggle('dark', next)
                  }}
                />
                <Label htmlFor="review-theme">深色</Label>
              </div>
              <details className="basis-full text-xs text-muted-foreground">
                <summary>评审说明</summary>
                <p className="mt-2">
                  基线 7e7d02f613。沿用真实 Monica
                  设置导航、智能体行、推理强度与权限、主题、选项控件和原生 diff 视图。「旧版 Claude
                  启动迁移」在打开设置前就已应用新版配置，可直接点开关左侧图标查看。切换到「Claude
                  启动迁移失败」可查看保留的旧配置。只替换待实现的模型接入区域，配置、CLI
                  安装与保存均为内存演示，不访问本机配置、模型或账户服务，不加载外层 Electron 窗口。
                </p>
              </details>
            </header>
            <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-background">
              {settingsOpen && !resetting ? (
                <Settings key={run} />
              ) : (
                <div className="m-auto">
                  <Button
                    variant="outline"
                    disabled={resetting}
                    onClick={() => openAgent(scenarios[scenario].agent)}
                  >
                    打开设置
                  </Button>
                </div>
              )}
            </div>
          </main>
        </ReviewContext.Provider>
        <Toaster theme={dark ? 'dark' : 'light'} position="bottom-right" />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Review />)
