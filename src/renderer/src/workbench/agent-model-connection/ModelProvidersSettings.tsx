import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  SettingsGroup,
  SettingsGroupHeader
} from '@/components/settings/section-layout/SettingsGroup'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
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
  type ModelConnectionAgent,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import { ModelProviderEditor } from './ModelProviderEditor'
import { ProviderAddSelect } from './ProviderAddSelect'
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
  ProviderIcon,
  type OperationFailure
} from './model-connection-ui'
import {
  finishProviderVisit,
  MODEL_PROVIDERS_SECTION_ID,
  openAgentModelConnectionSettings,
  readProviderVisit
} from './settings-integration'

type Editor = { provider: ProviderSummary | null }

export function ModelSubscriptionsHeading(): React.JSX.Element {
  return (
    <div lang="zh">
      <SettingsGroupHeader title="订阅账户" description="管理原有登录、切换和用量设置。" />
    </div>
  )
}

export function ModelProvidersSettings(): React.JSX.Element {
  const { data, phase, refresh } = useModelConnectionOverview()
  const [returnAgent] = useState(readProviderVisit)
  const [editor, setEditor] = useState<Editor | null>(() =>
    readProviderVisit() ? { provider: null } : null
  )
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

  useLayoutEffect(() => {
    if (returnAgent) {
      finishProviderVisit(returnAgent)
    }
  }, [returnAgent])
  useLayoutEffect(() => {
    if (!focusOnRead.current || phase === 'loading') {
      return
    }
    const id = focusOnRead.current
    focusOnRead.current = null
    const control = group.current?.querySelector<HTMLButtonElement>(`[data-provider-edit="${id}"]`)
    if (control && !control.disabled) {
      control.focus()
    } else {
      addButton.current?.focus()
    }
  }, [phase, data])

  function closeEditor(): void {
    const id = editor?.provider?.id
    if (id) {
      focusOnRead.current = id
      void refresh()
    } else {
      requestAnimationFrame(() => addButton.current?.focus())
    }
    setEditor(null)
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
      setDeleting(null)
      notifyModelConnectionChange()
      toast.success('供应商已删除。')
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
    const result = await modelConnectionCall((api) => api.addBuiltIn(id))
    addInFlight.current = false
    setAddingBuiltIn(false)
    if (result.ok) {
      focusOnRead.current = result.value.id
      notifyModelConnectionChange()
      toast.success('供应商已添加。')
    } else {
      void refresh()
      toast.error(CONNECTION_ERROR[result.code])
    }
  }

  const disabled = phase !== 'ready' || editor !== null || deleting !== null || addingBuiltIn

  return (
    <div lang="zh" id={MODEL_PROVIDERS_SECTION_ID}>
      <SettingsGroup
        bodyRef={group}
        title="模型供应商"
        description="同一把 API 密钥可以用于这个供应商的多种协议。订阅账户另行管理。"
        action={
          <ProviderAddSelect
            triggerRef={addButton}
            missing={data?.missingBuiltIns ?? []}
            disabled={disabled}
            onCustom={() => setEditor({ provider: null })}
            onBuiltIn={(id) => void addBuiltIn(id)}
          />
        }
      >
        {returnAgent && (
          <div className="amc-provider-row" data-settings-row="">
            <p className="amc-note">保存后可回到 {AGENT_NAME[returnAgent]} 选择模型。</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openAgentModelConnectionSettings(returnAgent)}
            >
              返回模型接入
            </Button>
          </div>
        )}
        {phase === 'loading' && (
          <div className="amc-provider-row" data-settings-row="" role="status">
            <p className="amc-note">正在读取本机模型供应商…</p>
          </div>
        )}
        {phase === 'unknown' && (
          <div className="amc-provider-row" data-settings-row="">
            <p className="amc-error" role="alert">
              无法读取本机模型供应商。下方如有记录，为上次读取的结果。
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>
              重新读取
            </Button>
          </div>
        )}
        {editor && (
          <ModelProviderEditor
            key={editor.provider?.id ?? 'new'}
            existing={editor.provider}
            ready={phase === 'ready'}
            onCancel={closeEditor}
            onSaved={(provider) => {
              focusOnRead.current = provider.id
              setEditor(null)
              notifyModelConnectionChange()
              toast.success('供应商已保存。到「智能体」选择模型并接入。')
            }}
          />
        )}
        {phase === 'ready' && !data?.providers.length && !editor && (
          <div className="amc-provider-row" data-settings-row="">
            <p className="amc-note">还没有模型供应商。点「＋」添加。</p>
          </div>
        )}
        {addingBuiltIn && (
          <div className="amc-provider-row" data-settings-row="" role="status">
            <p className="amc-note">正在添加内置供应商并获取模型…</p>
          </div>
        )}
        {data?.providers
          .filter(({ id }) => id !== editor?.provider?.id)
          .map((provider) => {
            const users = data.connections
              .filter((connection) => connection.providerId === provider.id)
              .flatMap((connection) =>
                isOpenCodeModelConnectionAgent(connection.agent)
                  ? (['opencode', 'opencode2'] as const)
                  : [connection.agent]
              )
            return (
              <div key={provider.id} className="amc-provider-row" data-settings-row="">
                <div className="amc-provider-identity">
                  <ProviderIcon builtIn={!!provider.builtIn} />
                  <div className="amc-provider-meta">
                    <h4 className="amc-heading">{provider.name}</h4>
                    <p className="amc-note">
                      {provider.endpoints.length} 种协议 ·{' '}
                      {provider.builtIn ? (
                        BUILT_IN_KEY_STATUS[provider.builtIn]
                      ) : provider.keyConfigured === false ? (
                        '不托管密钥'
                      ) : provider.keyHint ? (
                        <>
                          密钥尾号 <code className="amc-literal">••••{provider.keyHint}</code>
                        </>
                      ) : (
                        '密钥已保存'
                      )}
                    </p>
                    {users.length > 0 && (
                      <p className="amc-note">
                        由 {users.map((agent) => AGENT_NAME[agent]).join('、')} 使用，暂不能删除。
                      </p>
                    )}
                  </div>
                </div>
                <div className="amc-actions">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-provider-edit={provider.id}
                    aria-label={`编辑 ${provider.name}`}
                    disabled={disabled}
                    onClick={() => setEditor({ provider })}
                  >
                    编辑
                  </Button>
                  {users.length ? (
                    <AgentConnectionLinks agents={users} disabled={editor !== null} />
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`删除 ${provider.name}`}
                      disabled={disabled}
                      onClick={(event) => {
                        deleteButton.current = event.currentTarget
                        navigating.current = false
                        setDeleteFailure(null)
                        setDeleting(provider)
                      }}
                    >
                      删除
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
      </SettingsGroup>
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
              if (deleteButton.current?.isConnected && !deleteButton.current.disabled) {
                deleteButton.current.focus()
              } else {
                addButton.current?.focus()
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>删除供应商</DialogTitle>
              <DialogDescription>
                {deleting.builtIn
                  ? '删除会清除本机模型设置。之后可从加号重新添加，不会找回旧编辑。'
                  : '删除保存的地址、模型和密钥，不会改动订阅账户。'}
              </DialogDescription>
            </DialogHeader>
            <p className="amc-heading">{deleting.name}</p>
            {deleteFailure && (
              <>
                <FailureDetails failure={deleteFailure} />
                {deleteFailure.agents?.length ? (
                  <AgentConnectionLinks
                    agents={deleteFailure.agents}
                    onNavigate={() => {
                      navigating.current = true
                      setDeleting(null)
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
                {deletingBusy ? '正在删除…' : '删除供应商'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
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
              variant="outline"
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
