import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import {
  Bot,
  CircleUserRound,
  Globe,
  PanelLeft,
  Plug,
  Settings2,
  Sparkles,
  Terminal,
  Wrench
} from 'lucide-react'
import { useIsNarrowerThan } from '@/components/rail-page/use-is-narrower-than'
import { SettingsHeader } from '@/components/settings/navigation/SettingsHeader'
import { SettingsSidebar } from '@/components/settings/navigation/SettingsSidebar'
import { buildSettingsSearchResults } from '@/components/settings/navigation/settings-search-results'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import { SettingsSection } from '@/components/settings/section-layout/SettingsSection'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Toaster } from '@/components/ui/sonner'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { AccountPreview } from './AccountPreview'
import { scenarios, type ScenarioId } from './account-demo'
import { appStoreActions } from './review-store'
import './prototype.css'

const accountSection = {
  id: 'internal-accounts',
  title: '内网账户',
  description: '登录 W3 和建木账户',
  icon: CircleUserRound,
  group: 'setup',
  searchEntries: [
    { title: 'W3 账户', keywords: ['W3账户', 'W3 Account'] },
    { title: '建木账户', keywords: ['建木', 'Axodendron', 'MaaS'] }
  ]
} satisfies SettingsNavSection
const groups = [
  {
    id: 'setup',
    title: '初始设置',
    sections: [accountSection, { id: 'integrations', title: '集成', icon: Plug }]
  },
  {
    id: 'ai',
    title: 'AI 能力',
    sections: [
      { id: 'agents', title: '智能体', icon: Sparkles },
      { id: 'workbench-model-providers', title: 'AI 提供商账户', icon: CircleUserRound },
      { id: 'skills', title: '技能', icon: Wrench },
      { id: 'bots', title: 'Bot', icon: Bot }
    ]
  },
  {
    id: 'general',
    title: '通用',
    sections: [
      { id: 'general', title: '常规', icon: Settings2 },
      { id: 'terminal', title: '终端', icon: Terminal },
      { id: 'browser', title: '浏览器', icon: Globe }
    ]
  }
]
const sections = groups.flatMap((group) => group.sections)
function isScenarioId(value: string): value is ScenarioId {
  return Object.hasOwn(scenarios, value)
}
const searchCandidates = buildSettingsSearchResults([accountSection], (_section, entry) =>
  entry.title === 'W3 账户'
    ? 'w3-account'
    : entry.title === '建木账户'
      ? 'jianmu-account'
      : undefined
)

function SettingsCanvas({ scenario, revision }: { scenario: ScenarioId; revision: number }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const browseRef = useRef<HTMLButtonElement>(null)
  const [content, setContent] = useState<HTMLDivElement | null>(null)
  const [active, setActive] = useState<string>(accountSection.id)
  const [open, setOpen] = useState(true)
  const [navigationOpen, setNavigationOpen] = useState(false)
  const compact = useIsNarrowerThan(rootRef, 816)
  const title = sections.find((section) => section.id === active)?.title ?? '项目设置'

  function selectSection(id: string, target?: string) {
    appStoreActions.setSettingsSearchQuery('')
    setActive(id)
    setNavigationOpen(false)
    requestAnimationFrame(() => {
      content?.scrollTo(0, 0)
      if (target) {
        document.getElementById(target)?.scrollIntoView({ block: 'nearest' })
      }
      if (!compact) {
        content?.focus({ preventScroll: true })
      }
    })
  }

  function closeSettings() {
    appStoreActions.setSettingsSearchQuery('')
    setNavigationOpen(false)
    setOpen(false)
  }

  const sidebar = (
    <SettingsSidebar
      activeSectionId={active}
      settings={null}
      generalGroups={groups}
      repoSections={[]}
      projectTree={[]}
      searchCandidates={searchCandidates}
      searchInputRef={searchRef}
      inSheet={compact}
      onBack={closeSettings}
      onSkipToContent={compact ? undefined : () => content?.focus()}
      onSelectSection={(id) => selectSection(id)}
      onOpenSearchResult={(result) => selectSection(result.section.id, result.targetId)}
    />
  )
  const browseLabel = '浏览设置'
  return (
    <div
      ref={rootRef}
      className="settings-view-shell flex h-[min(72vh,660px)] min-h-[360px] overflow-hidden rounded-xl border border-border bg-background shadow-xs"
      aria-label="Monica 设置画布"
    >
      {open &&
        (compact ? (
          <Sheet
            open={navigationOpen}
            onOpenChange={(next) => {
              if (!next) {
                appStoreActions.setSettingsSearchQuery('')
              }
              setNavigationOpen(next)
            }}
          >
            <SheetContent
              side="left"
              aria-describedby={undefined}
              className="w-72 max-w-full"
              onOpenAutoFocus={(event) => {
                event.preventDefault()
                searchRef.current?.focus()
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                browseRef.current?.focus()
              }}
            >
              <SheetTitle className="sr-only">{browseLabel}</SheetTitle>
              {sidebar}
            </SheetContent>
          </Sheet>
        ) : (
          sidebar
        ))}
      <div data-settings-card="" hidden={!open} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SettingsHeader
          title={title}
          scrollElement={content}
          onRoot={() => selectSection('general')}
          onParent={() => selectSection('general')}
          onClose={closeSettings}
          navigationToggle={
            compact && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    ref={browseRef}
                    variant="ghost"
                    size="icon-sm"
                    aria-label={browseLabel}
                    aria-haspopup="dialog"
                    aria-expanded={navigationOpen}
                    onClick={() => setNavigationOpen(true)}
                  >
                    <PanelLeft />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{browseLabel}</TooltipContent>
              </Tooltip>
            )
          }
        />
        <div
          ref={setContent}
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek [scrollbar-gutter:stable] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="mx-auto flex w-full max-w-[784px] flex-col gap-6 px-3 pt-6 pb-24 sm:px-8">
            <div hidden={active !== accountSection.id}>
              <AccountPreview key={revision} scenario={scenario} />
            </div>
            {active !== accountSection.id && (
              <SettingsSection
                id={active}
                title={title}
                description="本原型只演示内网账户。"
                isActive
              >
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => selectSection(accountSection.id)}
                  >
                    打开内网账户
                  </Button>
                </div>
              </SettingsSection>
            )}
          </div>
        </div>
      </div>
      {!open && (
        <div className="m-auto space-y-3 p-4 text-center">
          <p className="text-sm text-muted-foreground">设置已关闭</p>
          <Button
            variant="outline"
            onClick={() => {
              setActive(accountSection.id)
              setOpen(true)
            }}
          >
            打开设置
          </Button>
        </div>
      )}
    </div>
  )
}

function Review() {
  const [scenario, setScenario] = useState<ScenarioId>('clean')
  const [revision, setRevision] = useState(0)
  const [dark, setDark] = useState(false)
  function resetScenario() {
    toast.dismiss()
    setRevision((value) => value + 1)
  }
  return (
    <TooltipProvider>
      <main className="mx-auto max-w-[1320px] space-y-4 p-3 sm:p-6">
        <header className="space-y-2">
          <h1 className="text-xl font-semibold">内网账户 · 评审原型</h1>
          <p className="text-sm text-muted-foreground">
            从「初始设置」打开内网账户，核对一键登录、部分成功和手动恢复。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="review-scenario">演示场景</Label>
            <Select
              value={scenario}
              onValueChange={(next) => {
                if (!isScenarioId(next)) {
                  return
                }
                setScenario(next)
                resetScenario()
              }}
            >
              <SelectTrigger id="review-scenario" aria-label="演示场景">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(scenarios)
                  .filter(isScenarioId)
                  .map((id) => (
                    <SelectItem key={id} value={id}>
                      {scenarios[id].title}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={resetScenario}>
              重置
            </Button>
            <div className="ml-1 flex items-center gap-2">
              <Label htmlFor="review-theme">深色</Label>
              <Switch
                id="review-theme"
                checked={dark}
                onCheckedChange={(next) => {
                  setDark(next)
                  document.documentElement.classList.toggle('dark', next)
                }}
              />
            </div>
          </div>
          <details className="text-xs text-muted-foreground">
            <summary>原型范围与基线</summary>
            <p className="mt-1">
              基线 2a34b34c1d。加载 Monica
              实际设置侧栏、搜索、页头、设置分组、按钮、徽标、退出弹窗、Toast
              及运行时主题；头像沿用现有账户样式。只有内网账户是完整页面；身份、等待、失败、官网登录窗口和页面跳转使用本地演示数据，不连接服务或保存凭据。
            </p>
          </details>
        </header>
        <SettingsCanvas scenario={scenario} revision={revision} />
      </main>
      <Toaster
        theme={dark ? 'dark' : 'light'}
        closeButton
        expand
        toastOptions={{ className: 'font-sans text-sm' }}
      />
    </TooltipProvider>
  )
}

await setRendererUiLanguage('zh')
const root = document.getElementById('root')
if (root) {
  createRoot(root).render(<Review />)
}
