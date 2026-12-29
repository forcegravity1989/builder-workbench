import { nativeChatPreferenceFor } from '../../../../shared/agent-launch/choices/structured-native-chat-launch-route'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { AgentPickerButton } from '@/components/onboarding/AgentPickerButton'
import { YoloPermissionsControl } from '@/components/onboarding/YoloPermissionsControl'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
import {
  authorizeFirstLaunchModels,
  useInternalAccountLink
} from '../internal-accounts/use-internal-account-link'
import { LaunchError } from './use-first-launch'
import { NativeChatInstallStrip } from '@/components/native-chat/host-access/NativeChatInstallStrip'
import { nativeChatInstallSlotState } from '@/components/native-chat/host-access/NativeChatInstallSlot'
import { useManagedRuntimeInstall } from '@/runtime/hosts/installation/use-managed-runtime-install'
import { appStoreActions } from '@/store/actions'
import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Download, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { useOnboardingFlow } from '@/components/onboarding/use-onboarding-flow'
import {
  isProviderModelEnabled,
  prioritizeAutoModels,
  type ModelConnectionResult,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import {
  modelConnectionCall,
  notifyModelConnectionChange
} from '../agent-model-connection/model-connection-data'
import {
  BUILT_IN_KEY_STATUS,
  CONNECTION_ERROR,
  NATIVE_UNAVAILABLE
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
  installing,
  setInstalling,
  flow,
  run,
  busy,
  login
}: {
  installing: boolean
  setInstalling: (value: boolean) => void
  flow: ReturnType<typeof useOnboardingFlow>
  run: LaunchTask
  busy: boolean
  login: () => void
}) {
  const [expanded, setExpanded] = useState(installing)
  const [configured, setConfigured] = useState(false)
  const w3 = useW3AccountStatus()
  const link = useInternalAccountLink()
  const wsl = flow.agentSurface === 'terminal' && flow.settings?.terminalWindowsShell === 'wsl.exe'
  const installed = flow.chatDetected?.includes('claude') || flow.detectedSet.has('claude')
  const catalog = getAgentCatalog()
  const chat = catalog.filter(
    (a) =>
      flow.chatDetected?.includes(a.id) &&
      nativeChatPreferenceFor(
        { agentDefaultSurface: 'chat', nativeChatProviders: flow.settings?.nativeChatProviders },
        a.id
      )
  )
  const shell = catalog.filter((a) => flow.detectedSet.has(a.id))
  const detected = chat.length + shell.length > 0
  const observation = useManagedRuntimeInstall({ kind: 'local' }, 'claude', expanded && !wsl)
  const slot = nativeChatInstallSlotState(observation, 'strip')
  const ready =
    observation.kind === 'active' &&
    observation.snapshot.kind === 'known' &&
    observation.snapshot.state.source !== null
  const { refreshDetectedAgents, setSelectedAgent } = flow
  useEffect(() => {
    if (!installing || !ready || wsl) {
      return
    }
    void refreshDetectedAgents(undefined, { wakeWslDistro: false }).catch(() => {})
  }, [installing, ready, wsl, refreshDetectedAgents])
  useEffect(() => {
    if (installing && installed && !wsl && !flow.selectedAgent) {
      setSelectedAgent('claude')
    }
  }, [installing, installed, wsl, flow.selectedAgent, setSelectedAgent])
  function retryDetection() {
    void run('正在检测 Claude Code…', async () => {
      const ids =
        flow.agentSurface === 'chat'
          ? await appStoreActions.refreshNativeDetectedAgents()
          : await refreshDetectedAgents(undefined, { wakeWslDistro: false })
      if (!ids.includes('claude')) {
        throw new LaunchError('未检测到 Claude Code，请稍后重新检测。')
      }
    })
  }
  async function configure() {
    const existing = await modelConnectionCall((api) => api.list())
    const reuse = existing.ok && models(existing.value.providers).length > 0
    if (!reuse) {
      const failure = await authorizeFirstLaunchModels(true)
      if (failure) {
        throw new LaunchError(failure)
      }
    }
    const conflict = read(await modelConnectionCall((api) => api.internalAccountIdentityConflict()))
    if (conflict === null) {
      throw new LaunchError('暂时无法核对 W3 和建木账户，请检查网络后重试。')
    }
    if (conflict) {
      throw new LaunchError('W3 和建木账户不一致，请先在设置中核对账户。')
    }
    const { providers } = reuse
      ? existing.value
      : read(await modelConnectionCall((api) => api.list()))
    const choice = models(providers)[0]
    if (!choice) {
      throw new LaunchError(
        `${providers
          .filter((p) => p.builtIn)
          .map((p) => p.builtIn && BUILT_IN_KEY_STATUS[p.builtIn])
          .join('，')}。没有可用的 Claude 模型，请在设置中检查模型提供商。`
      )
    }
    const { provider, endpoint, model } = choice
    const preview = read(
      await modelConnectionCall((api) =>
        api.preview({
          agent: 'claude',
          action: 'apply',
          selection: { providerId: provider.id, endpointId: endpoint.id, model }
        })
      )
    )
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

    flow.setSelectedAgent('claude')
    setConfigured(true)
    setInstalling(false)
  }
  return (
    <div className="bw-launch">
      {!detected && !installing && (flow.isDetectingAgents || flow.chatDetected === null) ? (
        <p>正在检测本机智能体…</p>
      ) : (
        (!detected || installing) && (
          <div className="box">
            <button
              className="line item w-full"
              aria-expanded={expanded}
              onClick={() => {
                if (!expanded) {
                  setInstalling(true)
                }
                setExpanded(!expanded)
              }}
            >
              <AgentIcon agent="claude" size={27} />
              <div className="grow">
                <strong>Claude Code　·　推荐</strong>
                <p>
                  {installed ? '已安装，可以继续配置建木。' : '支持聊天界面和终端，可接入建木。'}
                </p>
              </div>
              {expanded ? <ChevronDown /> : <ChevronRight />}
            </button>
            {expanded &&
              (wsl ? (
                <p className="item">
                  当前终端使用 WSL，请在对应发行版中配置，或返回选择聊天界面来设置本机 Claude。
                </p>
              ) : (
                <>
                  <div className="item">
                    <div className="line">
                      {installed ? <Check /> : <Download />}
                      {installed ? '1　已检测到 Claude Code' : '1　安装 Claude Code'}
                    </div>
                    {!installed &&
                      (slot.kind === 'install' ? (
                        <NativeChatInstallStrip slot={slot} agentLabel="Claude Code" />
                      ) : ready ? (
                        <div className="line">
                          <span role="status">已找到 Claude Code，等待智能体列表更新。</span>
                          <Button variant="outline" disabled={busy} onClick={retryDetection}>
                            重新检测
                          </Button>
                        </div>
                      ) : (
                        <p role="status">
                          {slot.kind === 'reserved'
                            ? '正在检测 Claude Code…'
                            : '暂时无法获取安装状态，请收起后重新展开。'}
                        </p>
                      ))}
                  </div>
                  <div className="line item">
                    <KeyRound />
                    <div className="grow">
                      2　配置建木<p>将建木模型配置写入 Claude Code 的 settings.json。</p>
                    </div>
                    {link.pending ? (
                      <>
                        <span role="status">{link.progress}</span>
                        <Button variant="outline" onClick={() => void link.cancel()}>
                          取消授权
                        </Button>
                      </>
                    ) : w3.status?.state !== 'signed-in' ? (
                      <Button disabled={busy} variant="outline" onClick={login}>
                        前往 W3 登录
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        disabled={busy || !installed}
                        onClick={() => void run('正在配置建木…', configure)}
                      >
                        配置建木
                      </Button>
                    )}
                  </div>
                </>
              ))}
          </div>
        )
      )}
      {configured && <p role="status">已将建木模型配置写入 Claude Code。</p>}
      {!chat.length && shell.length > 0 && flow.agentSurface === 'chat' && (
        <p>本机只检测到终端智能体。选择后将切换到终端。</p>
      )}
      {(['chat', 'terminal'] as const).map((surface) => {
        const group = surface === 'chat' ? chat : shell
        return (
          group.length > 0 && (
            <section key={surface}>
              <h3 className="mb-3 font-medium">
                {surface === 'chat' ? '聊天界面智能体' : '终端智能体'}
              </h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {group.map((agent) => (
                  <AgentPickerButton
                    key={agent.id}
                    agent={agent}
                    selected={flow.agentSurface === surface && flow.selectedAgent === agent.id}
                    onClick={() => {
                      flow.setAgentSurface(surface)
                      flow.setSelectedAgent(agent.id)
                    }}
                  />
                ))}
              </div>
            </section>
          )
        )
      })}
      <YoloPermissionsControl
        yoloPermissions={flow.yoloPermissions}
        onYoloPermissionsChange={flow.setYoloPermissions}
      />
      <p className="text-xs text-muted-foreground">
        之后可以在「设置 → 聊天界面」中更改默认智能体。
      </p>
    </div>
  )
}
