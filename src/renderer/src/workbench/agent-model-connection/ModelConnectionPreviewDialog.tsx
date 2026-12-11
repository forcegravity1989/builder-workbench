import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import {
  requiresModelConnectionExit,
  type ModelConnectionPreview,
  type ModelConnectionPreviewInput,
  type NativeUnavailableReason
} from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'
import {
  AGENT_NAME,
  FailureDetails,
  modelConnectionClientName,
  NATIVE_UNAVAILABLE,
  PROTOCOL_NAME,
  type OperationFailure
} from './model-connection-ui'
import { openAgentModelConnectionSettings } from './settings-integration'

export type PreviewTarget = {
  input: ModelConnectionPreviewInput
  update: boolean
  opener: HTMLButtonElement
}

export function ModelConnectionPreviewDialog({
  target,
  command,
  allowApply,
  unavailableReason,
  onClose,
  onCommitted,
  onNativeFailure,
  onPreviewRead
}: {
  target: PreviewTarget
  command: string
  allowApply: boolean
  unavailableReason?: NativeUnavailableReason
  onClose: () => void
  onCommitted: (preview: ModelConnectionPreview) => Promise<boolean>
  onNativeFailure: (failure: OperationFailure) => void
  onPreviewRead: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<ModelConnectionPreview | null>(null)
  const [failure, setFailure] = useState<OperationFailure | null>(null)
  const [working, setWorking] = useState<'reading' | 'writing' | null>('reading')
  const [outcomeUnknown, setOutcomeUnknown] = useState(false)
  const [exited, setExited] = useState(false)
  const exitHelpId = useId()
  const latest = useRef({ generation: 0 })
  const writing = useRef(false)
  const navigating = useRef(false)
  const disconnect = target.input.action === 'disconnect'
  const agent = AGENT_NAME[target.input.agent]
  const requiresExit = requiresModelConnectionExit(target.input.agent)
  const isDsh = target.input.agent === 'dsh'
  const canCommit =
    !!preview && !working && !failure && (disconnect || allowApply) && (!requiresExit || exited)
  const read = useCallback(async () => {
    const request = ++latest.current.generation
    setWorking('reading')
    setFailure(null)
    setPreview(null)
    setExited(false)
    const result = await modelConnectionCall((api) => api.preview(target.input))
    if (request !== latest.current.generation) {
      return
    }
    if (result.ok) {
      setPreview(result.value)
      onPreviewRead()
    } else {
      setFailure(result)
      onNativeFailure(result)
    }
    setWorking(null)
  }, [onNativeFailure, onPreviewRead, target.input])

  useEffect(() => {
    const requestState = latest.current
    void read()
    return () => {
      requestState.generation++
    }
  }, [read])

  async function commit(): Promise<void> {
    if (!preview || !canCommit || writing.current) {
      return
    }
    writing.current = true
    setWorking('writing')
    const confirmation = !requiresExit
      ? {}
      : isDsh
        ? { dshExited: exited }
        : { openCodeExited: exited }
    const result = await modelConnectionCall((api) =>
      api.commit({ token: preview.token, ...confirmation })
    )
    if (result.ok) {
      const readbackConfirmed = await onCommitted(preview)
      if (readbackConfirmed) {
        writing.current = false
        onClose()
        return
      }
      setOutcomeUnknown(true)
    } else {
      onNativeFailure(result)
      if (result.code === 'unknown') {
        setOutcomeUnknown(true)
      } else {
        setFailure(result)
      }
    }
    writing.current = false
    setWorking(null)
    setPreview(null)
  }

  const canReread =
    failure && !['in-use', 'incompatible', 'invalid-input', 'not-found'].includes(failure.code)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !writing.current) {
          onClose()
        }
      }}
    >
      <DialogContent
        lang="zh"
        size="form"
        initialFocus="cancel"
        scrollable
        busy={working === 'writing'}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (navigating.current) {
            return
          }
          if (target.opener.isConnected && !target.opener.disabled) {
            target.opener.focus()
          } else {
            target.opener
              .closest('[data-settings-row]')
              ?.querySelector<HTMLButtonElement>('button[aria-expanded]')
              ?.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {disconnect
              ? `解除 ${agent} 的模型接入`
              : target.update
                ? `更新 ${agent} 的模型接入`
                : `接入 ${agent}`}
          </DialogTitle>
          <DialogDescription>
            {disconnect
              ? '恢复接入前的相关字段，保留原有登录和无关设置。'
              : '读取同一份配置的 Monica 和外部 CLI 新会话会使用所选模型。'}
            {!requiresExit && '已打开的会话不变。'}
          </DialogDescription>
        </DialogHeader>
        {preview && <PreviewDetails preview={preview} command={command} />}
        {preview && requiresExit && (
          <div className="amc-stack">
            <p className="amc-note" id={exitHelpId}>
              {isDsh
                ? '先退出所有读取这份配置的本机 DeepSeek Harness 客户端及后台服务，包括 Monica 内和外部。只在已打开的客户端里新建会话不算退出。写入完成后再启动 DeepSeek Harness。'
                : '先退出会读取这份配置的本机 OpenCode 1.x 和 2.x，包括 Monica 内、外部客户端及后台服务。只用 /new 新建会话不算退出。写入完成后再启动 OpenCode。'}
            </p>
            <label className="amc-exit-confirmation">
              <Checkbox
                checked={exited}
                onCheckedChange={(checked) => setExited(checked === true)}
                disabled={working === 'writing'}
                aria-describedby={exitHelpId}
              />
              {`已退出所有会读取这份配置的 ${modelConnectionClientName(target.input.agent)} 客户端和后台服务`}
            </label>
          </div>
        )}
        {working && (
          <p role="status" className="amc-note">
            {working === 'reading' ? '正在读取原生配置，尚未修改文件…' : '正在写入并核对原生配置…'}
          </p>
        )}
        {failure && (
          <>
            <FailureDetails
              failure={failure}
              message={
                failure.code === 'in-use'
                  ? '部分配置字段已由另一个智能体管理。请到原接入更换或解除，不能在这里覆盖。'
                  : undefined
              }
            />
            {failure.agents
              ?.filter((item) => item !== target.input.agent)
              .map((owner) => (
                <Button
                  type="button"
                  key={owner}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigating.current = true
                    onClose()
                    openAgentModelConnectionSettings(owner)
                  }}
                >
                  查看由 {AGENT_NAME[owner]} 管理的接入
                </Button>
              ))}
          </>
        )}
        {outcomeUnknown && (
          <p role="alert" className="amc-error">
            无法从原生配置确认操作结果。关闭后重新读取配置，再决定下一步。
          </p>
        )}
        {!disconnect && !allowApply && !working && !failure && !outcomeUnknown && (
          <p role="alert" className="amc-error">
            {unavailableReason
              ? `关闭预览可返回智能体行。${NATIVE_UNAVAILABLE[unavailableReason]}`
              : '当前启动设置无法应用此预览。请关闭并核对智能体的本机 CLI 设置。'}
          </p>
        )}
        <DialogFooter
          start={
            canReread && !working ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => void read()}>
                重新读取配置
              </Button>
            ) : undefined
          }
        >
          <DialogCancel>{outcomeUnknown ? '关闭' : '取消'}</DialogCancel>
          {!outcomeUnknown && (
            <Button
              type="button"
              size="sm"
              variant={disconnect ? 'destructive' : 'default'}
              disabled={!canCommit}
              onClick={() => void commit()}
            >
              {disconnect ? '解除接入' : '应用到原生配置'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PreviewDetails({
  preview,
  command
}: {
  preview: ModelConnectionPreview
  command: string
}): React.JSX.Element {
  const { selection, credential } = preview
  return (
    <dl className="amc-preview">
      <dt>原生配置</dt>
      <dd>
        <code className="amc-literal">{preview.path}</code>
      </dd>
      <dt>启动方式</dt>
      <dd>
        本机 CLI：{command} · {preview.version}
      </dd>
      {preview.readers.length > 0 && (
        <>
          <dt>读取此配置</dt>
          <dd>{preview.readers.map((reader) => AGENT_NAME[reader]).join('、')}</dd>
        </>
      )}
      <dt>{preview.action === 'disconnect' ? '恢复字段' : '修改字段'}</dt>
      <dd>
        <code className="amc-literal">{preview.fields.join('、')}</code>
      </dd>
      <dt>凭据来源</dt>
      <dd>
        {credential.kind === 'managed'
          ? credential.ref
            ? '原生凭据文件中由 Monica 管理的条目：'
            : 'Monica 管理的凭据文件：'
          : '用户已有的环境变量（不会改写）：'}
        <code className="amc-literal">
          {credential.kind === 'managed' ? credential.path : credential.name}
        </code>
        {credential.kind === 'managed' && credential.ref && (
          <code className="amc-literal"> · {credential.ref}</code>
        )}
      </dd>
      <dt>供应商</dt>
      <dd>{selection.providerName}</dd>
      <dt>模型</dt>
      <dd>
        <code className="amc-literal">{selection.model}</code>
      </dd>
      <dt>端点</dt>
      <dd>
        {PROTOCOL_NAME[selection.protocol]} ·{' '}
        <code className="amc-literal">{selection.baseUrl}</code>
      </dd>
    </dl>
  )
}
