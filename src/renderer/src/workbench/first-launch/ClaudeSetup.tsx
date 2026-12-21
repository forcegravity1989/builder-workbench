import { useAppStore } from '@/store'
import { LaunchError } from './use-first-launch'
import { useState, type ReactNode } from 'react'
import { Check, Download, KeyRound, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { OnboardingInlineCommandTerminal } from '@/components/onboarding/OnboardingInlineCommandTerminal'
import type { useOnboardingFlow } from '@/components/onboarding/use-onboarding-flow'
import { agentSessionInstallCommand } from '../../../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  isProviderModelEnabled,
  prioritizeAutoModels,
  type ModelConnectionResult,
  type ModelConnectionPreview,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import {
  modelConnectionCall,
  notifyModelConnectionChange
} from '../agent-model-connection/model-connection-data'
import {
  BUILT_IN_KEY_STATUS,
  CONNECTION_ERROR,
  NATIVE_UNAVAILABLE,
  PROBE_ERROR
} from '../agent-model-connection/model-connection-ui'
import type { LaunchTask } from './Projects'

function read<T>(result: ModelConnectionResult<T>): T {
  if (!result.ok) {
    throw new LaunchError(
      result.reason ? NATIVE_UNAVAILABLE[result.reason] : CONNECTION_ERROR[result.code]
    )
  }
  return result.value
}
function models(providers: ProviderSummary[]) {
  return prioritizeAutoModels(
    providers.flatMap((provider) =>
      provider.builtIn === 'ready'
        ? provider.endpoints.flatMap((endpoint) =>
            endpoint.protocol === 'anthropic'
              ? endpoint.models
                  .filter((model) => isProviderModelEnabled(provider, endpoint, model))
                  .map((model) => ({ provider, endpoint, model }))
              : []
          )
        : []
    ),
    (x) => x.model
  )
}
export function ClaudeSetup({
  terminal,
  setTerminal,
  enabled,
  flow,
  children,
  run,
  busy,
  verified,
  setVerified
}: {
  terminal: boolean
  setTerminal: (value: boolean) => void
  enabled: boolean
  flow: ReturnType<typeof useOnboardingFlow>
  children: ReactNode
  run: LaunchTask
  busy: boolean
  verified: boolean
  setVerified: (value: boolean) => void
}) {
  const chat = flow.agentSurface === 'chat'
  const installed = chat
    ? flow.chatDetected?.includes('claude') === true
    : flow.detectedSet.has('claude')

  const [login, setLogin] = useState(false)
  const [account, setAccount] = useState('')
  const [options, setOptions] = useState<ReturnType<typeof models>>([])
  const [index, setIndex] = useState(0)
  const [preview, setPreview] = useState<ModelConnectionPreview>()
  const command = agentSessionInstallCommand('claude', isWindowsUserAgent() ? 'win32' : 'linux')
  const choice = options[index]
  function detect() {
    setTerminal(false)
    void run('正在检测 Claude Code…', async () => {
      const ids = chat
        ? await useAppStore.getState().refreshNativeDetectedAgents()
        : await flow.refreshDetectedAgents(undefined, { wakeWslDistro: true })
      if (!ids.includes('claude')) {
        throw new LaunchError('未检测到 Claude Code。请检查安装输出，安装完成后重新检测。')
      }
      setTerminal(false)
      flow.setSelectedAgent('claude')
    })
  }
  async function connect() {
    setOptions([])
    setPreview(undefined)
    setIndex(0)
    setVerified(false)
    let status = read(await modelConnectionCall((api) => api.axodendronStatus()))
    if (status.kind !== 'signed-in') {
      setLogin(true)
      try {
        status = read(await modelConnectionCall((api) => api.axodendronSignIn()))
      } finally {
        setLogin(false)
      }
    }
    if (status.kind !== 'signed-in') {
      throw new LaunchError(
        status.kind === 'cancelled' ? '已取消登录。' : '无法登录建木，请检查网络后重试。'
      )
    }
    setAccount(status.name)
    notifyModelConnectionChange()
    const { providers } = read(await modelConnectionCall((api) => api.list()))
    const available = models(providers)
    if (!available.length) {
      throw new LaunchError(
        `${providers
          .flatMap((p) => (p.builtIn ? [`${p.name} · ${BUILT_IN_KEY_STATUS[p.builtIn]}`] : []))
          .join('，')}。没有可用的 Claude 模型，请在设置中检查模型提供商。`
      )
    }
    setOptions(available)
  }
  async function apply() {
    if (!preview || !choice) {
      return
    }
    const { provider, endpoint, model } = choice
    setPreview(undefined)
    read(await modelConnectionCall((api) => api.commit({ token: preview.token })))
    notifyModelConnectionChange()
    const result = read(await modelConnectionCall((api) => api.list()))
    if (
      result.connectionIssues.claude ||
      !result.connections.some(
        (c) =>
          c.agent === 'claude' &&
          c.providerId === provider.id &&
          c.endpointId === endpoint.id &&
          c.model === model
      )
    ) {
      throw new LaunchError('无法核实写入后的 Claude 配置，请在设置中检查接入状态。')
    }
    await testConnection(choice)
  }
  async function verifyExisting() {
    setVerified(false)
    const result = read(await modelConnectionCall((api) => api.list()))
    const current = result.connections.find((c) => c.agent === 'claude')
    const provider = result.providers.find((p) => p.id === current?.providerId)
    const endpoint = provider?.endpoints.find((e) => e.id === current?.endpointId)
    if (
      result.connectionIssues.claude ||
      !current ||
      !provider ||
      !endpoint ||
      !current.model ||
      endpoint.protocol !== 'anthropic' ||
      !isProviderModelEnabled(provider, endpoint, current.model)
    ) {
      throw new LaunchError('未找到可测试的 Claude 接入配置。可以登录建木，或稍后在设置中检查。')
    }
    await testConnection({ provider, endpoint, model: current.model })
  }
  async function testConnection({ provider, endpoint, model }: ReturnType<typeof models>[number]) {
    const response = await modelConnectionCall((api) =>
      api.probe({
        providerId: provider.id,
        expectedRevision: provider.revision,
        protocol: endpoint.protocol,
        baseUrl: endpoint.baseUrl,
        model
      })
    )
    if (!response.ok || response.value.kind !== 'model-response') {
      throw new LaunchError(
        `模型测试未通过。${
          !response.ok
            ? CONNECTION_ERROR[response.code]
            : response.value.kind === 'model-list'
              ? '未收到模型回复。'
              : PROBE_ERROR[response.value.kind]
        }`
      )
    }
    flow.setSelectedAgent('claude')
    setVerified(true)
  }
  if (!enabled) {
    return <>{children}</>
  }
  if (!chat && flow.settings?.terminalWindowsShell === 'wsl.exe') {
    return (
      <>
        <p>当前终端使用 WSL。请在对应发行版中配置代理，或返回选择聊天界面来设置本机 Claude。</p>
        {children}
      </>
    )
  }
  return (
    <div className="bw-launch proposal scrollbar-sleek overflow-y-auto">
      <div className="box shrink-0">
        <div className="line row">
          <span className="badgeIcon">{installed ? <Check /> : <Terminal />}</span>
          <div className="grow">
            Claude Code
            <p>
              {installed
                ? '已检测到 Claude Code，可沿用已有配置。'
                : '在本机终端运行 Claude 官方安装命令。'}
            </p>
          </div>
          {!installed && command && !terminal && (
            <Button disabled={busy} onClick={() => setTerminal(true)}>
              <Download />
              下载安装
            </Button>
          )}
          {!installed && (
            <Button disabled={busy} variant="outline" onClick={detect}>
              重新检测
            </Button>
          )}
          {installed && !verified && (
            <Button
              variant="outline"
              disabled={busy || terminal}
              onClick={() => void run('正在测试…', verifyExisting)}
            >
              测试已有配置
            </Button>
          )}
          {installed && flow.selectedAgent !== 'claude' && (
            <Button onClick={() => flow.setSelectedAgent('claude')} disabled={busy}>
              使用 Claude
            </Button>
          )}
        </div>
        {terminal && command && (
          <>
            <Button variant="outline" onClick={() => setTerminal(false)}>
              关闭安装终端
            </Button>
            <OnboardingInlineCommandTerminal
              command={command}
              forceHostRuntime
              title="安装 Claude Code"
              ariaLabel="Claude 安装终端"
              terminalHeightPx={160}
              onCommandFinished={detect}
              onTerminalExit={detect}
            />
          </>
        )}
        <div className="line row">
          <span className="badgeIcon">{verified ? <Check /> : <KeyRound />}</span>
          <div className="grow">
            建木{account && ` · ${account}`}
            <p>
              {verified
                ? 'Claude Code 模型测试通过。'
                : '登录后选择模型，确认后写入本机 Claude 配置并发送测试请求。'}
            </p>
          </div>
          {login ? (
            <Button
              variant="outline"
              onClick={() => void modelConnectionCall((api) => api.axodendronCancelSignIn())}
            >
              取消登录
            </Button>
          ) : (
            <Button
              disabled={busy || terminal || !installed}
              variant="outline"
              onClick={() => void run('正在读取建木模型…', connect)}
            >
              {account ? '重新读取' : '登录建木'}
            </Button>
          )}
        </div>
        {choice && !verified && (
          <div className="preview">
            <div className="line spread">
              <select
                aria-label="建木模型"
                disabled={busy}
                value={index}
                onChange={(e) => {
                  setIndex(Number(e.target.value))
                  setPreview(undefined)
                }}
              >
                {options.map((x, i) => (
                  <option key={JSON.stringify([x.provider.id, x.endpoint.id, x.model])} value={i}>
                    {x.provider.name} / {x.model}
                  </option>
                ))}
              </select>
              {!preview && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run('正在预览…', async () =>
                      setPreview(
                        read(
                          await modelConnectionCall((api) =>
                            api.preview({
                              agent: 'claude',
                              action: 'apply',
                              selection: {
                                providerId: choice.provider.id,
                                endpointId: choice.endpoint.id,
                                model: choice.model
                              }
                            })
                          )
                        )
                      )
                    )
                  }
                >
                  预览配置
                </Button>
              )}
            </div>
            {preview && (
              <>
                <pre>
                  {preview.path} · {preview.fields.join('、')}
                </pre>
                {preview.notices?.map((n) => (
                  <p key={n.message}>{n.message}</p>
                ))}
                {preview.diffs
                  ?.filter((d) => !d.private)
                  .map((d) => (
                    <pre key={d.path}>{d.text}</pre>
                  ))}
                <div className="line end">
                  <Button disabled={busy} variant="outline" onClick={() => setPreview(undefined)}>
                    取消
                  </Button>
                  <Button disabled={busy} onClick={() => void run('正在写入并测试…', apply)}>
                    确认接入并测试
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <fieldset disabled={busy || terminal} className="min-w-0">
        <legend className="mb-3 font-medium">默认代理与权限</legend>
        {children}
      </fieldset>
    </div>
  )
}
