import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useAppStore } from '@/store/index'
import {
  dshInstallArgs,
  type DshAction,
  type DshStatus
} from '../../../shared/workbench/agent-model-connection'

export function DshTuiButton({
  worktreeId,
  renderTrigger
}: {
  worktreeId?: string | null
  renderTrigger?: (label: string, busy: boolean, open: () => void) => ReactNode
}) {
  const invoke = window.api?.agentModelConnection?.dshTui
  const [status, setStatus] = useState<DshStatus>({})
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const refreshOnClose = useRef(false)
  const run = useCallback(
    async (action: DshAction) => {
      if (!invoke) {
        return
      }
      setBusy(true)
      try {
        const result = await invoke(action)
        setStatus(result.ok ? result.value : { message: '无法管理本机 DSH TUI。' })
        if (result.ok && result.value.launcher && (action === 'install' || action === 'update')) {
          refreshOnClose.current = true
        }
      } catch {
        setStatus({ message: '操作失败，请重新检查。' })
      } finally {
        setBusy(false)
      }
    },
    [invoke]
  )
  useEffect(() => {
    void run('inspect')
  }, [run])
  if (!invoke || !['win32', 'darwin'].includes(window.api.platform.get().platform)) {
    return null
  }
  const action = status.action
  const label =
    action === 'install'
      ? '安装 DSH TUI'
      : action === 'update'
        ? `更新 TUI 至 ${status.latest}`
        : '检查 TUI 更新'
  function showDialog() {
    setOpen(true)
    if (!action) {
      void run('check')
    }
  }
  return (
    <>
      {renderTrigger ? (
        renderTrigger(label, busy, showDialog)
      ) : (
        <Button size="xs" variant="outline" disabled={busy} onClick={showDialog}>
          {label}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy && !next) {
            return
          }
          setOpen(next)
          if (!next && refreshOnClose.current) {
            refreshOnClose.current = false
            void useAppStore.getState().refreshDetectedAgentsIfStale(worktreeId, true)
          }
        }}
      >
        <DialogContent>
          <DialogTitle>本机 DSH TUI</DialogTitle>
          <DialogDescription>
            {status.launcher
              ? `启动器 ${status.launcher} · 运行版本 ${
                  status.profile ?? '尚未初始化'
                }${status.latest ? ` · npm 最新版 ${status.latest}` : ''}`
              : '安装需要本机已配置 Node.js 和 npm。'}
          </DialogDescription>
          {busy ? (
            <p role="status">正在执行，请稍候…</p>
          ) : (
            <>
              {status.message ? (
                <pre className="max-h-48 scrollbar-sleek overflow-auto whitespace-pre-wrap break-all text-xs">
                  {status.message}
                </pre>
              ) : !action && status.latest ? (
                <p>
                  {status.profile
                    ? '当前已是最新版。'
                    : '启动器已是最新版。请新建 DSH TUI 会话，联网初始化运行环境。'}
                </p>
              ) : null}
              {action && (
                <>
                  <code className="select-text break-all rounded bg-muted p-2 text-xs">
                    {action === 'install' ? `npm ${dshInstallArgs.join(' ')}` : 'dsh-tui update'}
                  </code>
                  <p className="text-sm">
                    {action === 'install'
                      ? '此命令会全局安装或替换 DSH 后端和 TUI。首次启动还需联网初始化。'
                      : '更新可能同时更改启动器、运行环境和 DSH 后端。'}
                    新版可能迁移工作区和定时任务数据，旧版将无法读取。请先退出 DSH 并备份 DSH_HOME
                    指向的目录（默认 ~/.dsh）。
                  </p>
                </>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => void run('check')}>
                  重新检查
                </Button>
                {action && (
                  <Button onClick={() => void run(action)}>
                    {action === 'install' ? '执行安装' : '确认更新'}
                  </Button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
