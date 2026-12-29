import { AccountWelcomeCard, AccountWaitingCard, AccountSignedInCards } from './W3PreviewCards'
import { WorkbenchIntegrationsPane } from '@/components/settings/integrations/WorkbenchIntegrationsPane'
import { IntegrationCardShell } from '@/components/integrations/presentation/integration-card-shell'
import { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { Button } from '@/components/ui/button'
import {
  Github,
  MessageSquare,
  Terminal,
  Monitor,
  Plus,
  ChevronDown,
  Folder,
  FolderGit2,
  Check,
  ChevronRight,
  Download,
  KeyRound,
  LoaderCircle
} from 'lucide-react'
import './proposal.css'
import './revision.css'
import { YoloPermissionsControl } from '@/components/onboarding/YoloPermissionsControl'
const params = new URLSearchParams(location.search)
const repos = ['monica-web', 'design-system', 'gateway']
const root = 'D:/Projects/'
function Action({ main, ...props }) {
  return <Button variant={main ? 'default' : 'outline'} size="sm" {...props} />
}
function Row({ icon, title, detail, children, done }) {
  return (
    <div className="line row">
      <span className="badgeIcon">{done ? <Check /> : icon}</span>
      <div className="grow">
        {title}
        <p>{detail}</p>
      </div>
      {children}
    </div>
  )
}
import { createRoot } from 'react-dom/client'
import { useAppStore } from '@/store'
import { useOnboardingFlow, hint } from './host'
import { OnboardingStepper } from '@/components/onboarding/OnboardingStepper'
import { OnboardingFooter } from '@/components/onboarding/OnboardingFooter'
import { AgentSurfaceStep } from '@/components/onboarding/AgentSurfaceStep'
import { ThemeStep } from '@/components/onboarding/ThemeStep'
import { WindowsTerminalStep } from '@/components/onboarding/WindowsTerminalStep'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { NotificationStep } from '@/components/onboarding/NotificationStep'
import { stepCopy } from '@/components/onboarding/onboarding-step-copy'
import { formatBwCliInstallCommandLines } from '@/../../shared/bw-cli-install-commands'
import { AddRepoLocalStartStep } from '@/components/sidebar/project-admission/dialog/AddRepoStartSteps'
import logo from '../../../../resources/icon.png'
import '@/assets/main.css'
import '@/workbench/workbench-tokens.css'
import './optimized.css'
import { TeamBindingForm } from '@/workbench/TeamBindingForm'
window.api = {
  w3Account: { onStatusChanged: () => () => {} },
  teamCollaboration: {
    listGroupSpaces: async () => ({
      ok: true,
      truncated: false,
      spaces: ['Monica PL 群', '研发协作组', '设计系统小组'].map((name, i) => ({
        name,
        spaceId: String(1001 + i),
        ownerName: '林晓',
        memberCount: 3
      }))
    }),
    resolveGroupSpace: async ({ spaceId }) => ({ ok: true, spaceId, groupId: `80${spaceId}` })
  },
  settings: { previewGhosttyImport: async () => ({ found: false }) },
  shell: { openUrl: hint, pickAudio: hint },
  notifications: {
    getPermissionStatus: async () => ({ platform: 'win32', supported: false }),
    playSound: async () => {
      hint()
      return { played: true }
    }
  }
}
const pages = {
  agent_surface: ['选择交互方式', '你希望怎样使用智能体？', '选择新会话默认打开的位置。'],
  w3: ['W3 登录', 'W3 账户', '使用 W3 账户登录。'],
  agents: ['选择智能体', '选择默认智能体', '选择新会话使用的工具，之后可以在设置中更改。'],
  theme: ['外观', stepCopy.theme.title, stepCopy.theme.subtitle],
  apps: ['连接集成', '连接集成', '按需连接。未登录的服务可以稍后在设置中补充。'],
  windows_terminal: ['Windows 终端', '设置 Windows 终端', '选择新终端默认使用的 Shell。'],
  sound: ['设置通知', stepCopy.notifications.title, stepCopy.notifications.subtitle],
  projects: [
    '添加项目',
    '添加项目',
    <>
      选择本机的项目文件夹、Git 仓库，或包含多个项目的文件夹。
      <br />
      也可以克隆远程仓库，或在本机创建空项目。
    </>
  ],
  team: [
    '团队设置',
    '团队设置',
    '添加你所在的 WeLink PL 群，方便查找团队成员、对接他们的 Bot。也可以稍后再添加。'
  ]
}
const entry = params.get('page')
const login = params.has('connected') || params.has('denied') || params.has('sync')
function Setup() {
  const base = useOnboardingFlow()
  const [d, set] = useState({
    page: pages[entry] ? entry : 'agent_surface',
    w3: login || params.has('w3'),
    WeLink: login ? 'ok' : 'login',
    GitHub: 'login',
    CodeHub: 'install',
    tools: params.has('none') ? [] : params.has('cli') ? ['gemini'] : ['claude', 'codex', 'gemini'],
    agent:
      params.has('none') || params.has('cli')
        ? ''
        : params.has('unconfigured')
          ? 'claude'
          : 'codex',
    selections: [],
    projects: entry === 'team' ? [{ name: repos[0] }] : [],
    fail: params.has('fail'),
    deny: params.has('denied'),
    sync: params.has('sync')
  })
  const patch = useCallback((x) => set((s) => ({ ...s, ...x })), [])
  useLayoutEffect(() => {
    window.api.w3Account.status = async () => ({ state: d.w3 ? 'signed-in' : 'signed-out' })
    useAppStore.setState(({ preflightStatus }) => ({
      preflightStatus: {
        ...preflightStatus,
        welink: { installed: true, authenticated: d.WeLink === 'ok' }
      }
    }))
  }, [d.w3, d.WeLink])
  const { page, modal, end } = d
  const steps = Object.keys(pages)
  const i = steps.indexOf(page)
  const go = (page) => patch({ page, modal: null, returnTo: null, pending: null })
  const next = () => {
    const target = d.returnTo || steps[i + 1]
    if (target) {
      return go(target)
    }
    if (d.selections.length) {
      return patch({ remind: true })
    }
    patch({ end: '已进入工作区' })
  }
  const back = () => go(d.returnTo || steps[i - 1])
  const exit = () => patch({ modal: '退出引导' })
  useEffect(() => {
    function key(e) {
      if (modal || end || e.isComposing) {
        return
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        exit()
      }
      if (e.ctrlKey && e.key === 'Enter' && !e.target.closest('input,select,textarea')) {
        next()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const f = {
    ...d,
    patch,
    base,
    go,
    visit: (page) =>
      patch({
        returnTo: d.page,
        page,
        modal: null
      })
  }
  if (end) {
    return (
      <div className="proposal done finish">
        <h1>{end}</h1>
        <p>评审演示结束。已保留本次选择，可从帮助菜单重新打开初始设置。</p>
        <Action main onClick={() => patch({ end: null, page: 'agent_surface', returnTo: null })}>
          帮助 · 重新打开初始设置
        </Action>
      </div>
    )
  }
  return (
    <div className={page === 'theme' || page === 'sound' ? 'frame native' : 'frame'}>
      <section data-onboarding-modal role="dialog" aria-label="Monica 初始设置">
        <div className="brand">
          <img width="28" src={logo} />
          Monica <span>简体中文</span>
        </div>
        <div className="progress">
          <OnboardingStepper
            progressSteps={steps.map((id, index) => ({ step: { id, label: pages[id][0] }, index }))}
            stepIndex={i}
            progressStepIndex={i}
            onJump={(j) => go(steps[j])}
          />
        </div>
        <h1 className="font-semibold leading-[1.15] tracking-tight text-foreground text-[34px]">
          {pages[page][1]}
        </h1>
        <p className="sub">
          {page === 'agents'
            ? d.tools.length
              ? `检测到 ${d.tools.length} 个本机智能体。请选择新会话使用的工具。`
              : '未检测到本机智能体。可以现在安装，也可以稍后再设置。'
            : pages[page][2]}
        </p>
        <div className="content scrollbar-sleek" key={page}>
          {page === 'agent_surface' ? (
            <AgentSurfaceStep
              agentSurface={base.agentSurface}
              onSelect={(surface) => {
                base.setAgentSurface(surface)
                if (surface === 'chat' && d.agent === 'gemini') {
                  patch({ agent: '' })
                }
              }}
              noChatAgentDetected={params.has('cli')}
            />
          ) : page === 'theme' ? (
            <ThemeStep
              {...base}
              onThemeChange={base.setTheme}
              lookBaseline={base.themeLookBaseline}
              onLookBaselineChange={base.setThemeLookBaseline}
            />
          ) : page === 'sound' ? (
            <NotificationStep settings={base.settings} updateSettings={base.updateSettings} />
          ) : page === 'windows_terminal' ? (
            <WindowsTerminalStep {...base} />
          ) : (
            <div
              className={
                page === 'apps' || page === 'w3' || (page === 'team' && d.w3 && d.WeLink === 'ok')
                  ? ''
                  : 'proposal'
              }
            >
              <Panel f={f} />
            </div>
          )}
        </div>
        <OnboardingFooter
          exitLabel="退出引导"
          shouldShowSetUpLater
          onSetUpLater={exit}
          stepIndex={i}
          onBack={back}
          showPrimary
          primaryLabel={
            d.returnTo ? `返回${pages[d.returnTo][0]}` : page === 'team' ? '去工作区' : '继续'
          }
          shortcutModifierLabel="Ctrl"
          onPrimary={next}
        />
        <Dialog open={!!modal} onOpenChange={(open) => !open && patch({ modal: null })}>
          <DialogContent className="sm:max-w-[520px]">
            {modal && <Popup key={modal} f={f} />}
          </DialogContent>
        </Dialog>
      </section>
    </div>
  )
}

const tools = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI' }
function Panel({ f }) {
  const { page } = f
  if (page === 'w3') {
    return <Accounts f={f} />
  }
  if (page === 'agents') {
    return <Agents f={f} />
  }
  if (page === 'apps') {
    return <WorkbenchIntegrationsPane renderCard={(id) => <Integration id={id} f={f} />} />
  }
  if (page === 'projects') {
    return <Projects f={f} />
  }
  if (page === 'team') {
    return <Team f={f} />
  }
  return null
}
function Accounts({ f: { patch, w3 } }) {
  const [syncing, setSyncing] = useState(false)
  useEffect(() => {
    if (!syncing) {
      return
    }
    const timer = setTimeout(() => {
      setSyncing(false)
      patch({ w3: true })
    }, 1700)
    return () => clearTimeout(timer)
  }, [syncing, patch])
  return (
    <div id="w3-account" className="mx-auto w-full max-w-[560px]">
      {w3 ? (
        <AccountSignedInCards
          name="林晓"
          avatarInitial="林"
          detail="工号 00012345"
          badge="已登录"
          signOut={{ label: '退出登录', run: () => patch({ modal: '退出 W3' }) }}
          web={{
            label: '打开 W3 首页',
            description: 'w3.huawei.com · 使用此 W3 账户在内置浏览器中打开',
            opened: '演示模式下不打开 W3 首页。',
            failed: '无法打开 W3 首页。',
            open: async () => undefined
          }}
        />
      ) : syncing ? (
        <AccountWaitingCard
          title="正在从系统浏览器复用登录…"
          body="将启动一个临时系统浏览器会话为你完成免密登录，无需任何操作。"
          waiting="正在同步…"
          note="W3 账号接口确认有效身份后即为登录完成，本页面会自动更新。"
          cancel={{ label: '取消同步', run: () => setSyncing(false) }}
        />
      ) : (
        <AccountWelcomeCard
          title="欢迎回来"
          body="使用你的 W3 账户登录。内置浏览器中的内网站点将复用此登录。"
          reuse={{ label: '从系统浏览器复用登录', run: () => setSyncing(true) }}
          manual={{ label: '使用华为 W3 登录', run: () => patch({ modal: '登录 W3' }) }}
          note="无需输入账号密码。是否免密取决于 W3 会话与企业策略。"
        />
      )}
    </div>
  )
}
function Agents({ f }) {
  const { base, patch, tools: list, agent } = f
  const select = (id, surface) => {
    base.setAgentSurface(surface)
    patch({ agent: id })
  }
  const recommend = !list.length || (f.newInstall && !f.config)
  return (
    <>
      {recommend && (
        <div className="box">
          <button
            className="line item"
            onClick={() => patch({ expand: !f.expand })}
            aria-expanded={!!f.expand}
          >
            <AgentIcon agent="claude" size={27} />
            <div className="grow">
              <strong>Claude Code　·　推荐</strong>
              <p>
                {list.length ? '已安装，可以继续配置建木。' : '支持聊天界面和终端，可接入建木。'}
              </p>
            </div>
            {f.expand ? <ChevronDown /> : <ChevronRight />}
          </button>
          {f.expand && (
            <>
              <Row
                title="1　安装 Claude Code"
                icon={<Download />}
                detail={list.length ? '已检测到 Claude Code' : '下载并安装到本机。'}
                done={list.length}
              >
                {!list.length && (
                  <Action main onClick={() => patch({ modal: '安装 Claude Code' })}>
                    下载 Claude Code
                  </Action>
                )}
              </Row>
              <Row
                title="2　配置建木"
                icon={<KeyRound />}
                detail={
                  f.w3
                    ? '将建木模型配置写入 Claude Code 的 settings.json。'
                    : '请先在 W3 登录页登录。'
                }
              >
                <Action disabled={!list.length || !f.w3} onClick={() => patch({ config: true })}>
                  配置建木
                </Action>
              </Row>
            </>
          )}
        </div>
      )}
      {list.length > 0 && (
        <>
          {list.length === 1 && list[0] === 'gemini' && base.agentSurface === 'chat' && (
            <div className="warn">本机只检测到终端智能体。选择后将切换到终端。</div>
          )}
          {['chat', 'terminal'].map((surface) => {
            const group = list.filter((id) => surface === 'terminal' || id !== 'gemini')
            return group.length ? (
              <div key={surface}>
                <h3>{surface === 'chat' ? '聊天界面智能体' : '终端智能体'}</h3>
                <div className="tiles">
                  {group.map((id) => (
                    <button
                      key={id}
                      className="choice line box"
                      aria-pressed={agent === id && base.agentSurface === surface}
                      onClick={() => select(id, surface)}
                    >
                      <AgentIcon agent={id} size={22} />
                      <span className="grow">{tools[id]}</span>
                      <span className="radio" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null
          })}
          {params.has('unconfigured') && agent === 'claude' && !f.config && !f.newInstall && (
            <div className="line spread">
              <p>
                {f.w3
                  ? '将建木模型配置写入 Claude Code 的 settings.json。'
                  : '请先在 W3 登录页登录。'}
              </p>
              <Action disabled={!f.w3} onClick={() => patch({ config: true })}>
                配置建木
              </Action>
            </div>
          )}
          {f.config && <p role="status">已将建木模型配置写入 ~/.claude/settings.json（模拟）</p>}
        </>
      )}
      <YoloPermissionsControl
        yoloPermissions={base.yoloPermissions}
        onYoloPermissionsChange={base.setYoloPermissions}
      />
      <p className="text-xs text-muted-foreground">
        {base.agentSurface === 'chat'
          ? '可随时在「设置 → 聊天界面」中切换回来，也可以通过「+」菜单在终端中启动任意智能体。'
          : '也想用聊天？可随时在「设置 → 聊天界面」中开启。'}
      </p>
    </>
  )
}
// 用终端字符模拟扫码输出，不生成真实登录链接。
function sampleCode() {
  const pixel = (x, y) => {
    for (const [a, b] of [
      [0, 0],
      [22, 0],
      [0, 22]
    ]) {
      const r = Math.max(Math.abs(x - a - 3), Math.abs(y - b - 3))
      if (r <= 4) {
        return r === 3 || r <= 1
      }
    }
    return y < 29 && Math.sin(x * 173 + y * 71 + x * y) > 0
  }
  return Array.from({ length: 15 }, (_, i) =>
    Array.from(
      { length: 29 },
      (_, x) => ' ▀▄█'[Number(pixel(x, i * 2)) + 2 * Number(pixel(x, i * 2 + 1))]
    ).join('')
  ).join('\n')
}
function Integration({ id, f }) {
  const [Icon, detail, loginCommand] = {
    GitHub: [Github, '仓库和拉取请求', 'gh auth login'],
    CodeHub: [Terminal, '内网仓库和合并请求', 'codehub-cli auth login --all'],
    WeLink: [MessageSquare, '连接团队、发送报告和诊断文件', 'welink-cli auth login']
  }[id]
  const [phase, setPhase] = useState('')
  const terminal = useRef(null)
  const installed = f[id] !== 'install'
  const done = f[id] === 'ok'
  const scan = id === 'WeLink'
  const start = () => setPhase(installed ? 'login' : 'install')
  const install = phase === 'install' || phase === 'installed' || phase === 'error'
  const running = phase === 'install' || phase === 'login'
  const command = install ? formatBwCliInstallCommandLines('codehub')[0] : loginCommand
  const { patch, fail } = f
  useEffect(() => {
    if (!phase) {
      return
    }
    terminal.current.focus({ preventScroll: true })
    terminal.current.scrollIntoView({ block: 'nearest' })
    if (phase === 'prompt' && scan) {
      const timer = setTimeout(() => setPhase('expired'), 60000)
      return () => clearTimeout(timer)
    }
    if (!running) {
      return
    }
    const timer = setTimeout(() => {
      if (fail) {
        setPhase(scan ? 'expired' : 'error')
        patch({ fail: false })
      } else if (install) {
        setPhase('installed')
        patch({ [id]: 'login' })
      } else {
        setPhase('prompt')
      }
    }, 700)
    return () => clearTimeout(timer)
  }, [phase, running, scan, install, id, fail, patch])
  function confirm() {
    if (phase === 'expired' || phase === 'error' || phase === 'installed') {
      start()
      return
    }
    if (phase !== 'prompt') {
      return
    }
    setPhase('')
    patch({ [id]: 'ok' })
  }
  const retry = phase === 'expired' || phase === 'error'
  return (
    <>
      <IntegrationCardShell
        icon={<Icon className="size-5" />}
        name={id}
        description={detail}
        statusTone={done ? 'connected' : 'attention'}
        statusLabel={done ? '林晓已登录' : installed ? '未登录' : '未安装'}
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              done
                ? patch({ modal: `退出 ${id}` })
                : phase && phase !== 'installed'
                  ? setPhase('')
                  : start()
            }
          >
            {done
              ? '退出登录'
              : phase && phase !== 'installed'
                ? '关闭终端'
                : installed
                  ? '登录'
                  : '安装'}
          </Button>
        }
      >
        {phase && (
          <div
            className="cmd"
            ref={terminal}
            tabIndex={0}
            role="region"
            aria-label={`${id} 命令提示符`}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === 'c') {
                setPhase('')
              }
              if (e.key === 'Enter' && !e.ctrlKey && e.target === e.currentTarget) {
                e.preventDefault()
                confirm()
              }
            }}
          >
            <div className="cmdBar">
              命令提示符 · {id}（演示）
              <button onClick={() => setPhase('')} aria-label="关闭命令提示符">
                ×
              </button>
            </div>
            <div className="stdout">
              <div>C:\Users\Lin&gt;{command}</div>
              {running ? (
                install ? (
                  'npm install …'
                ) : (
                  `正在连接 ${id} …`
                )
              ) : retry ? (
                <div>
                  {scan ? '二维码已过期。' : '连接超时，请检查网络。'}{' '}
                  <button onClick={start}>重试 ↵</button>
                </div>
              ) : phase === 'installed' ? (
                <div>
                  added 1 package <button onClick={start}>继续登录 ↵</button>
                </div>
              ) : (
                <>
                  {scan ? (
                    <>
                      <div>请使用 WeLink 扫码登录</div>
                      <pre aria-label="不可扫描的示例码">{sampleCode()}</pre>
                    </>
                  ) : id === 'GitHub' ? (
                    <div>? Where do you use GitHub? › GitHub.com</div>
                  ) : (
                    <div>Password: ▋</div>
                  )}
                  <button onClick={confirm}>
                    {scan
                      ? '模拟已扫码'
                      : id === 'GitHub'
                        ? '模拟完成授权'
                        : '模拟提交密码，请勿输入真实密码'}{' '}
                    ↵
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </IntegrationCardShell>{' '}
    </>
  )
}
function Projects({ f }) {
  const { patch, projects } = f
  return (
    <>
      <div className="box">
        <Row icon={<FolderGit2 />} title="本地或远程项目" detail="添加的项目会显示在下方。">
          <Action main onClick={() => patch({ modal: '添加项目' })}>
            <Plus />
            添加项目
          </Action>
        </Row>
      </div>
      {projects.length > 0 && (
        <div className="box">
          {projects.map(({ name, folder, group }) => (
            <Row
              key={name}
              icon={folder ? <Folder /> : <FolderGit2 />}
              title={name}
              detail={[group?.name, folder ? '普通文件夹' : 'Git 仓库'].filter(Boolean).join(' · ')}
            >
              <Action
                aria-label={`移除 ${name}`}
                onClick={() => patch({ projects: projects.filter((x) => x.name !== name) })}
              >
                移除
              </Action>
            </Row>
          ))}
        </div>
      )}
    </>
  )
}
function Team({ f }) {
  const { patch, w3, WeLink, visit, selections, bound } = f
  if (w3 && WeLink === 'ok') {
    return (
      <>
        {f.remind && <p role="alert">请先绑定所选群聊，或取消选择后再去工作区。</p>}
        <TeamBindingForm
          selections={selections}
          onSelectionChange={(selections) => patch({ selections, failed: false, remind: false })}
          hideAuthStatus
          excludedSpaceIds={(bound ?? []).map((group) => group.spaceId)}
          multiple
          switching={false}
          editedLocally={false}
          loading={false}
          failed={f.failed}
          onCancel={() => {}}
          onSubmit={() =>
            patch(
              f.deny
                ? { failed: true, deny: false }
                : {
                    bound: [...(bound ?? []), ...selections],
                    selections: [],
                    remind: false,
                    failed: false
                  }
            )
          }
        />
        {f.sync && bound && (
          <Row icon={<Monitor />} title="成员和主机同步失败" detail="群已绑定，无需重新绑定。">
            <Action onClick={() => patch({ sync: false })}>重试同步</Action>
          </Row>
        )}
        {bound?.length > 0 && (
          <ul aria-label="已绑定的团队" className="mt-4 space-y-2 border-t pt-3 text-sm">
            {bound.map((group) => (
              <li key={group.spaceId} className="flex items-baseline gap-2">
                <span className="shrink-0 text-muted-foreground">已绑定</span>
                <span className="min-w-0 break-words">{group.name}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }
  return (
    <div className="box">
      {!w3 ? (
        <Row icon={<KeyRound />} title="登录 W3" detail="用于查询你加入的群聊。">
          <Action onClick={() => visit('w3')}>前往 W3 登录</Action>
        </Row>
      ) : (
        <Row
          icon={<MessageSquare />}
          title="登录 WeLink"
          detail="请先登录 WeLink，再回来绑定团队。"
        >
          <Action onClick={() => visit('apps')}>前往连接集成</Action>
        </Row>
      )}
    </div>
  )
}
function Popup({ f }) {
  const { modal: m, patch } = f
  const close = useCallback((changes = {}) => patch({ modal: null, ...changes }), [patch])
  const [git, initGit] = useState(false)
  const [value, input] = useState('')
  const command = m === '安装 Claude Code'
  useEffect(() => {
    if (!command) {
      return
    }
    const timer = setTimeout(
      () => close({ tools: ['claude'], agent: 'claude', newInstall: true }),
      850
    )
    return () => clearTimeout(timer)
  }, [command, close])
  if (m === '添加项目') {
    return (
      <AddRepoLocalStartStep
        repoCount={f.projects.length}
        isAdding={false}
        onBrowse={() => patch({ modal: '浏览文件夹' })}
        onOpenCloneStep={() => patch({ modal: '从 URL 克隆' })}
        onOpenCreateStep={() => patch({ modal: '新建项目' })}
      />
    )
  }
  const exists = (name) => f.projects.some((x) => x.name.toLowerCase() === name.toLowerCase())
  function add(names, folder = false, group = false) {
    const added = names
      .filter((n) => !exists(n))
      .map((name) => ({ name, folder, group: group ? { name: 'Projects' } : null }))
    if (!added.length) {
      return
    }
    close({ projects: [...f.projects, ...added] })
  }
  const clone = m === '从 URL 克隆'
  const name = clone
    ? value
        .split('/')
        .pop()
        .replace(/\.git$/, '')
    : value.trim()
  const valid =
    !!name &&
    !exists(name) &&
    !/[\\/:*?"<>|]/.test(name) &&
    !/^\.+$/.test(name) &&
    (!clone || /^(https?:\/\/|git@)[^\s]+\/.+/.test(value))
  const account = m === '登录 W3'
  const out = m.startsWith('退出 ')
  const key = m.slice(3)
  return (
    <>
      <DialogTitle>{m}</DialogTitle>
      <DialogDescription>
        {m === '退出引导'
          ? '结束本次引导并保留已完成的设置。可从帮助菜单重新打开初始设置。'
          : account
            ? '请在登录窗口完成 W3 授权。'
            : command
              ? '模拟操作 · 已自动启动，无需输入命令。'
              : out
                ? '仅退出当前账户，其他账户保持登录。'
                : '选择示例数据体验，不会操作本机文件。'}
      </DialogDescription>
      <div className="proposal">
        {m === '退出引导' ? (
          <div className="line end">
            <Action onClick={() => close({ end: '已退出引导', pending: null })}>退出引导</Action>
            <Action main onClick={() => close()}>
              继续设置
            </Action>
          </div>
        ) : out ? (
          <Action
            onClick={() =>
              close({
                [key === 'W3' ? 'w3' : key]: key === 'W3' ? false : 'login',
                selections: [],
                bound: null,
                failed: false
              })
            }
          >
            确认退出
          </Action>
        ) : account ? (
          <Row
            icon={<KeyRound />}
            title="林晓 · 示例账户"
            detail="原型不会读取浏览器中的登录信息。"
          >
            <Action main onClick={() => close({ w3: true })}>
              模拟确认登录
            </Action>
          </Row>
        ) : command ? (
          <Row
            icon={<LoaderCircle className="animate-spin" />}
            title="正在下载安装…"
            detail="Claude Code"
          >
            <Action onClick={() => close()}>取消</Action>
          </Row>
        ) : m === '浏览文件夹' ? (
          <div className="box">
            {[
              [repos[0], 'Git 仓库'],
              ['Notes', '普通文件夹'],
              ['Projects', '包含 3 个仓库']
            ].map(([n, desc], i) => (
              <button
                className="item line"
                key={n}
                disabled={i !== 2 && exists(n)}
                onClick={() => (i === 2 ? patch({ modal: '导入目录' }) : add([n], i === 1))}
              >
                <Folder />
                <span className="grow">
                  {n}
                  <p>{i !== 2 && exists(n) ? '已添加' : desc}</p>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        ) : m === '导入目录' ? (
          <>
            <p>Projects　/　{repos.join('、')}</p>
            <Action disabled={repos.every(exists)} main onClick={() => add(repos, false, true)}>
              创建项目群组
            </Action>
            <Action disabled={repos.every(exists)} onClick={() => add(repos)}>
              分别添加 {repos.filter((n) => !exists(n)).length} 个新项目
            </Action>
            <Action disabled={exists('Projects')} onClick={() => add(['Projects'], true)}>
              作为普通文件夹打开
            </Action>
          </>
        ) : (
          <>
            <input
              aria-label={clone ? '仓库地址' : '项目名称'}
              placeholder={clone ? 'https://example.org/team/demo.git' : '项目名称'}
              value={value}
              onChange={(e) => input(e.target.value)}
            />
            <p>
              {exists(name)
                ? '该项目已添加'
                : valid
                  ? root + name
                  : clone
                    ? '请输入有效的 Git 仓库地址'
                    : '输入新项目名称，在 D:/Projects 下创建文件夹。'}
            </p>
            {!clone && (
              <label>
                <input type="checkbox" checked={git} onChange={(e) => initGit(e.target.checked)} />{' '}
                初始化 Git 仓库
              </label>
            )}
            <Action main disabled={!valid} onClick={() => add([name], !clone && !git)}>
              {clone ? '克隆并添加' : '创建项目'}
            </Action>
          </>
        )}
      </div>
    </>
  )
}
createRoot(document.querySelector('#demo')).render(
  <TooltipProvider>
    <Setup />
  </TooltipProvider>
)
