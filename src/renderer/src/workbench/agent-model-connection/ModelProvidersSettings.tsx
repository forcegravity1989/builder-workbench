import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  SettingsGroup,
  SettingsGroupHeader
} from '@/components/settings/section-layout/SettingsGroup'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  isOpenCodeModelConnectionAgent,
  isProviderModelEnabled,
  type ModelConnectionAgent,
  type ProviderProtocol,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import { ModelProviderEditor } from './ModelProviderEditor'
import { MaskedProviderKey } from './MaskedProviderKey'
import { useModelProviderEditor } from './use-model-provider-editor'
import { ProviderAddSelect } from './ProviderAddSelect'
import { ProviderImportSelect } from './ProviderImportSelect'
import { ProviderListSkeleton } from './ModelConnectionSkeletons'
import { ProviderSettingsRow } from './ProviderSettingsRow'
import { useAddProviderToast, useProviderListToasts } from './provider-list-toasts'
import {
  modelConnectionCall,
  notifyModelConnectionChange,
  useModelConnectionOverview
} from './model-connection-data'
import {
  AGENT_NAME,
  BUILT_IN_KEY_STATUS,
  CONNECTION_ERROR,
  FailureDetails,
  formatBuiltInKeyStatus,
  SavedProviderIcon,
  type OperationFailure
} from './model-connection-ui'
import {
  MODEL_PROVIDERS_SECTION_ID,
  openAgentModelConnectionSettings
} from './settings-integration'

export function ModelSubscriptionsHeading({ runtime }: { runtime: ReactNode }): React.JSX.Element {
  return (
    <SettingsGroupHeader
      title={<span lang="zh">AI 订阅账户</span>}
      description={<span lang="zh">登录或切换账户，查看用量并调整相关设置</span>}
      action={runtime}
      wrapAction
    />
  )
}

export function ModelProvidersSettings(): React.JSX.Element {
  const { data, phase, refresh, refreshQuietly } = useModelConnectionOverview('providers')
  const {
    editor,
    rowReads,
    open,
    retry,
    close: closeEditor
  } = useModelProviderEditor(refreshQuietly)
  useProviderListToasts(phase)
  const addProgress = useAddProviderToast()
  const [deleting, setDeleting] = useState<ProviderSummary | null>(null)
  const [deleteFailure, setDeleteFailure] = useState<OperationFailure | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [addingBuiltIn, setAddingBuiltIn] = useState(false)
  const addInFlight = useRef(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement | null>(null)
  const deleteInFlight = useRef(false)
  const navigating = useRef(false)
  const group = useRef<HTMLDivElement>(null)
  const focusOnRead = useRef<string | null>(null)
  const retryButton = useRef<HTMLButtonElement>(null)

  function focusProvider(id?: string): void {
    const control = id
      ? group.current?.querySelector<HTMLButtonElement>(`[data-provider-edit="${id}"]`)
      : addButton.current
    if (control && !control.disabled) {
      control.focus()
    } else if (addButton.current && !addButton.current.disabled) {
      addButton.current.focus()
    } else {
      retryButton.current?.focus()
    }
  }

  useLayoutEffect(() => {
    if (!focusOnRead.current || phase === 'loading') {
      return
    }
    const id = focusOnRead.current
    focusOnRead.current = null
    focusProvider(id)
  }, [phase, data])

  function startDelete(provider: ProviderSummary, opener?: HTMLButtonElement): void {
    deleteButton.current = opener ?? null
    navigating.current = false
    setDeleteFailure(null)
    setDeleting(provider)
  }

  async function remove(): Promise<void> {
    if (!deleting || deleteInFlight.current || deleteFailure) {
      return
    }
    deleteInFlight.current = true
    setDeletingBusy(true)
    setDeleteFailure(null)
    const result = await modelConnectionCall((api) =>
      api.removeProvider({
        id: deleting.id,
        expectedRevision: deleting.revision
      })
    )
    deleteInFlight.current = false
    setDeletingBusy(false)
    if (result.ok) {
      focusOnRead.current = deleting.id
      setDeleting(null)
      closeEditor()
      notifyModelConnectionChange()
      toast.success('提供商已删除')
    } else {
      setDeleteFailure(result)
    }
  }

  async function addBuiltIn(id: string): Promise<void> {
    if (addInFlight.current) {
      return
    }
    addInFlight.current = true
    setAddingBuiltIn(true)
    addProgress.showProgress()
    const result = await modelConnectionCall((api) => api.addBuiltIn(id))
    addProgress.stopProgress()
    addInFlight.current = false
    setAddingBuiltIn(false)
    if (result.ok) {
      focusOnRead.current = result.value.id
      notifyModelConnectionChange()
      toast.success('提供商已添加')
    } else {
      void refresh()
      toast.error(CONNECTION_ERROR[result.code])
    }
  }

  const disabled = phase !== 'ready' || editor !== null || deleting !== null || addingBuiltIn

  return (
    <div lang="zh" id={MODEL_PROVIDERS_SECTION_ID} className="@container/providers">
      <SettingsGroup
        bodyRef={group}
        title="模型提供商"
        description="配置 API 地址、密钥和可用模型"
        action={
          <div className="flex items-center gap-2">
            <ProviderImportSelect disabled={disabled} />
            <ProviderAddSelect
              triggerRef={addButton}
              missing={data?.missingBuiltIns ?? []}
              disabled={disabled}
              onCustom={() => void open(null)}
              onBuiltIn={(id) => void addBuiltIn(id)}
            />
          </div>
        }
      >
        {phase === 'loading' && !data && <ProviderListSkeleton />}
        {phase === 'unknown' && (
          <div className="amc-provider-row" data-settings-row="">
            {data?.providers.length ? <Badge variant="outline">上次读取的结果</Badge> : null}
            <Button
              ref={retryButton}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void refresh()}
            >
              重新读取
            </Button>
          </div>
        )}
        {(phase === 'ready' || (phase === 'loading' && data)) && !data?.providers.length && (
          <div className="amc-provider-row" data-settings-row="">
            <p className="amc-note">还没有模型提供商，可添加或导入配置</p>
          </div>
        )}
        {data?.providers.map((provider) => {
          const needsAuthorization =
            provider.builtIn === 'signed-out' || provider.builtIn === 'expired'
          const keyRead =
            rowReads[provider.id] ??
            (provider.builtIn === 'pending' || provider.builtIn === 'failed'
              ? provider.builtIn
              : undefined)
          const users = data.connections
            .filter((connection) => connection.providerId === provider.id)
            .flatMap((connection) =>
              isOpenCodeModelConnectionAgent(connection.agent)
                ? (['opencode', 'opencode2'] as const)
                : [connection.agent]
            )
          return (
            <ProviderSettingsRow
              key={provider.id}
              id={provider.id}
              name={provider.name}
              disabled={disabled || keyRead !== undefined}
              inUse={users.length > 0}
              onReadKey={
                provider.builtIn && !disabled && keyRead !== 'pending'
                  ? () => void retry(provider)
                  : undefined
              }
              onEdit={() => void open(provider)}
              onDelete={() => startDelete(provider)}
              identity={
                <span className="amc-provider-identity">
                  <SavedProviderIcon provider={provider} />
                  <span className="amc-provider-meta">
                    <span className="amc-heading block leading-5">{provider.name}</span>
                    <ProviderMetadata provider={provider} keyRead={keyRead} />
                  </span>
                </span>
              }
              shortcuts={
                users.length > 0 || keyRead === 'failed' || needsAuthorization ? (
                  <>
                    {(keyRead === 'failed' || needsAuthorization) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled || keyRead === 'pending'}
                        aria-label={`重新读取 ${provider.name} 的 API 密钥`}
                        onClick={() => void retry(provider)}
                      >
                        {needsAuthorization ? '使用 W3 授权' : '重试'}
                      </Button>
                    )}
                    <AgentConnectionLinks agents={users} disabled={disabled} />
                  </>
                ) : undefined
              }
            />
          )
        })}
      </SettingsGroup>
      {editor && (
        <ModelProviderEditor
          key={editor.provider?.id ?? 'new'}
          existing={editor.provider}
          preparedKey={editor.key}
          keyRefreshing={editor.refreshing}
          builtInSummary={
            editor.provider?.builtIn
              ? data?.providers.find(({ id }) => id === editor.provider?.id)
              : undefined
          }
          ready={phase === 'ready'}
          removeBlocked={data?.connections.some(
            (connection) => connection.providerId === editor.provider?.id
          )}
          onRemove={
            editor.provider
              ? (opener) => editor.provider && startDelete(editor.provider, opener)
              : undefined
          }
          onCancel={closeEditor}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!focusOnRead.current) {
              focusProvider(editor.provider?.id)
            }
          }}
          onSaved={(provider) => {
            focusOnRead.current = provider.id
            closeEditor()
            notifyModelConnectionChange()
            toast.success('提供商已保存。到「智能体」选择模型并接入')
          }}
        />
      )}
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !deleteInFlight.current) {
            setDeleting(null)
            if (deleteFailure) {
              void refresh()
            }
          }
        }}
      >
        {deleting && (
          <DialogContent
            size="confirm"
            lang="zh"
            scrollable
            initialFocus="cancel"
            busy={deletingBusy}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              if (navigating.current) {
                return
              }
              if (!focusOnRead.current) {
                if (deleteButton.current?.isConnected && !deleteButton.current.disabled) {
                  deleteButton.current.focus()
                } else {
                  focusProvider(deleting.id)
                }
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="break-words">删除 {deleting.name} 提供商</DialogTitle>
              <DialogDescription>
                {deleting.builtIn
                  ? '删除会清除本机模型设置。之后可从加号重新添加，不会找回旧编辑'
                  : '删除保存的地址、模型和密钥，不会改动订阅账户'}
              </DialogDescription>
            </DialogHeader>
            {deleteFailure && (
              <>
                <FailureDetails failure={deleteFailure} />
                {deleteFailure.agents?.length ? (
                  <AgentConnectionLinks
                    agents={deleteFailure.agents}
                    onNavigate={() => {
                      navigating.current = true
                      setDeleting(null)
                      closeEditor()
                    }}
                  />
                ) : null}
              </>
            )}
            <DialogFooter>
              <DialogCancel>取消</DialogCancel>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={deletingBusy || deleteFailure !== null}
                onClick={() => void remove()}
              >
                {deletingBusy ? '正在删除…' : '删除提供商'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}

function ProviderMetadata({
  provider,
  keyRead
}: {
  provider: ProviderSummary
  keyRead?: 'pending' | 'failed'
}): React.JSX.Element {
  const protocols = new Set<ProviderProtocol>()
  const models = new Set<string>()
  for (const endpoint of provider.endpoints) {
    for (const model of endpoint.models) {
      if (isProviderModelEnabled(provider, endpoint, model)) {
        protocols.add(endpoint.protocol)
        models.add(model)
      }
    }
  }

  const counts = `${protocols.size} 个协议 · ${models.size} 个模型`
  if (!keyRead && provider.keyHint) {
    return (
      <span className="amc-note flex min-w-0 items-baseline gap-1 leading-4">
        <MaskedProviderKey hint={provider.keyHint} />
        <span className="shrink-0 whitespace-nowrap">· {counts}</span>
      </span>
    )
  }

  const statusCopy =
    keyRead === 'pending'
      ? BUILT_IN_KEY_STATUS.pending
      : provider.builtIn === 'failed'
        ? formatBuiltInKeyStatus('failed', provider.builtInFailure)
        : keyRead
          ? BUILT_IN_KEY_STATUS[keyRead]
          : provider.builtIn
            ? BUILT_IN_KEY_STATUS[provider.builtIn]
            : provider.keyConfigured === false
              ? '不托管密钥'
              : '密钥已保存'

  return (
    <span className="amc-note block break-words leading-4">
      {statusCopy}
      {' · '}
      {counts}
    </span>
  )
}

function AgentConnectionLinks({
  agents,
  disabled,
  onNavigate
}: {
  agents: ModelConnectionAgent[]
  disabled?: boolean
  onNavigate?: () => void
}): React.JSX.Element {
  return (
    <>
      {agents.map((agent) => (
        <Tooltip key={agent}>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-muted-inset"
              aria-label={`查看 ${AGENT_NAME[agent]} 接入`}
              disabled={disabled}
              onClick={() => {
                onNavigate?.()
                openAgentModelConnectionSettings(agent)
              }}
            >
              <AgentIcon agent={agent} size={16} />
            </Button>
          </TooltipTrigger>
          <TooltipContent lang="zh">查看 {AGENT_NAME[agent]} 接入</TooltipContent>
        </Tooltip>
      ))}
    </>
  )
}
