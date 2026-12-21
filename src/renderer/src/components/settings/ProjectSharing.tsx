import { useState, useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  ProjectEdit,
  ProjectSettings,
  ProjectMode,
  ProjectResult
} from '../../../../shared/project-share'
import type { RuntimeAccessGrant } from '../../../../shared/remote-runtime/host-catalog/runtime-access-grants'
import { Button } from '../ui/button'

const field = 'min-w-0 rounded border bg-background p-2 text-sm'
export function ProjectSharing({ grants }: { grants: RuntimeAccessGrant[] }): React.JSX.Element {
  const repos = useAppStore((s) => s.repos)
  const hosts = useAppStore((s) => s.runtimeEnvironments)
  const members = grants.filter((g) => g.parentDeviceId && g.teamBinding && g.projectFingerprint)
  const [root, setRoot] = useState('')
  const [deviceId, setDevice] = useState('')
  const [mode, setMode] = useState<ProjectMode>('read')
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<ProjectSettings>({ grants: [] })
  const [busy, setBusy] = useState(false)
  const [host, setHost] = useState('')
  useEffect(() => {
    let alive = true
    void window.api.mobile.projectShare({ action: 'list' }).then(
      (result) => {
        if (alive) {
          setSettings((prev) => ({ ...result, code: prev.code }))
        }
      },
      () => {
        if (alive) {
          setError('无法读取项目授权')
        }
      }
    )
    return () => {
      alive = false
    }
  }, [grants])
  async function edit(change: ProjectEdit): Promise<void> {
    setBusy(true)
    setError('')
    try {
      setSettings(await window.api.mobile.projectShare(change))
    } catch (e) {
      setError(String(e))
      setSettings(
        await window.api.mobile.projectShare({ action: 'list' }).catch(() => ({ grants: [] }))
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3 text-sm">
      <h3 className="font-medium">共享项目</h3>
      <p className="text-muted-foreground text-xs">
        旧团队整机授权已暂停。请先让成员升级客户端并通过团队链接连接，再为每个项目授权。目录中包括隐藏文件，请先移出密钥。完全访问会直接改动本机文件，使用改动过的脚本和
        Git 配置前请先检查。
      </p>
      <input
        className={`${field} w-full`}
        list="local-share-projects"
        placeholder="选择本机项目或输入完整目录"
        value={root}
        onChange={(e) => setRoot(e.target.value)}
      />
      <datalist id="local-share-projects">
        {repos.map((repo) => (
          <option key={repo.id} value={repo.path} />
        ))}
      </datalist>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="成员"
          className={field}
          value={deviceId}
          onChange={(e) => setDevice(e.target.value)}
        >
          <option value="">选择成员</option>
          {members.map((g) => (
            <option key={g.deviceId} value={g.deviceId}>
              {g.name} · {g.teamBinding?.memberId} · {g.projectFingerprint}
            </option>
          ))}
        </select>
        <select
          aria-label="项目权限"
          className={field}
          value={mode}
          onChange={(e) => setMode(e.target.value === 'full' ? 'full' : 'read')}
        >
          <option value="read">只读</option>
          <option value="full">完全访问</option>
        </select>
        <Button
          size="sm"
          disabled={!root || !deviceId || busy}
          onClick={() => void edit({ action: 'grant', root, deviceId, mode })}
        >
          授权并生成新码
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === 'read'
          ? '只允许浏览、预览和搜索文件。'
          : '允许修改和删除文件、运行终端和智能体，直接更改本机文件。运行修改后的脚本前请检查内容。请只授权给可信成员。'}{' '}
        重新授权会结束该成员在此项目的会话。
      </p>
      {error && <p role="alert">{error}</p>}
      {settings.code && (
        <div className="rounded border p-2">
          仅私发给本次授权的成员，关闭后不可再次查看。
          <input
            aria-label="项目授权码"
            className={`${field} w-full`}
            readOnly
            onFocus={(e) => e.target.select()}
            value={settings.code}
          />
          <Button size="sm" onClick={() => setSettings({ grants: settings.grants })}>
            隐藏授权码
          </Button>
        </div>
      )}
      {settings.grants.some((g) => g.root === root) && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void edit({ action: 'stop', root })}
        >
          停止共享此项目
        </Button>
      )}
      {settings.grants.map((g) => (
        <div key={g.id} className="flex items-center gap-2">
          <span className="flex-1 break-all">
            {g.root} · {members.find((m) => m.deviceId === g.deviceId)?.name ?? g.deviceId} ·{' '}
            {g.mode === 'full' ? '完全访问' : '只读'}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setRoot(g.root)
              setDevice(g.deviceId)
              setMode(g.mode)
            }}
          >
            修改
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void edit({ action: 'remove', id: g.id })}
          >
            移除
          </Button>
        </div>
      ))}
      <h3 className="font-medium">访问共享项目</h3>
      <select
        className={field}
        aria-label="已连接主机"
        value={host}
        onChange={(e) => setHost(e.target.value)}
      >
        <option value="">选择已配对主机</option>
        {hosts.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
      </select>
      {host && <RemoteProject key={host} host={host} />}
    </section>
  )
}
function RemoteProject({ host }: { host: string }): React.JSX.Element {
  const [code, setCode] = useState('')
  const [project, setProject] = useState<ProjectResult>()
  const [path, setPath] = useState('')
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [session, setSession] = useState('')
  const [busy, setBusy] = useState(false)
  const element = useRef<HTMLDivElement>(null)
  async function run(action: string, program?: string): Promise<void> {
    setBusy(true)
    try {
      const result = await send(host, code, { action, path, query, program })
      if (action === 'open') {
        setProject(result)
      }
      if (result.session) {
        setSession(result.session)
      }
      setText(result.text ?? '')
    } catch {
      setText('请求被拒绝或主机不可用，请核对授权、路径和沙箱状态。')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!session || !element.current) {
      return
    }
    const term = new Terminal({ cols: 100, rows: 30, fontSize: 12 })
    term.open(element.current)
    term.focus()
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let input = ''
    term.onData((data) => {
      input += data
    })
    async function poll(): Promise<void> {
      try {
        if (input) {
          const chunk = input.slice(0, 32768)
          input = input.slice(chunk.length)
          await send(host, code, { action: 'input', session, input: chunk })
        }
        if (!active) {
          return
        }
        const result = await send(host, code, { action: 'poll', session })
        if (!active) {
          return
        }
        if (result.text) {
          term.write(result.text)
        }
        if (result.ended) {
          setText('终端已退出。请检查共享工具是否已安装。')
          return
        }
        timer = setTimeout(() => void poll(), 120)
      } catch {
        if (active) {
          setSession('')
          setText('连接中断或授权已变更。')
        }
      }
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
      term.dispose()
    }
  }, [host, code, session])
  return (
    <div className="space-y-2">
      {!project ? (
        <>
          <input
            type="password"
            className={field}
            placeholder="项目授权码"
            value={code}
            onChange={(e) => setCode(e.target.value.trim())}
          />
          <Button size="sm" disabled={busy || code.length !== 64} onClick={() => void run('open')}>
            打开项目
          </Button>
        </>
      ) : (
        <>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setSession('')
              setProject(undefined)
              setCode('')
              setText('')
              setPath('')
              setQuery('')
            }}
          >
            关闭项目
          </Button>
          <span>断开后 30 秒内可用原码重连终端</span>
          <div>
            {project.name} · {project.mode === 'read' ? '只读' : '完全访问'}
          </div>
          <input
            className={`${field} w-full`}
            placeholder="相对路径，留空为项目根目录"
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void run('browse')}>
              浏览
            </Button>
            <Button size="sm" disabled={busy || !path} onClick={() => void run('read')}>
              预览
            </Button>
            <input
              className={field}
              placeholder="搜索文件内容"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button size="sm" disabled={busy || !query} onClick={() => void run('search')}>
              搜索
            </Button>
          </div>
          {!session &&
            project.sessions?.map((s) => (
              <Button size="sm" key={s.id} onClick={() => setSession(s.id)}>
                恢复 {s.program}
              </Button>
            ))}
          {project.mode === 'full' && (
            <div className="flex flex-wrap gap-1">
              {session ? (
                <Button
                  size="sm"
                  onClick={() => {
                    void send(host, code, { action: 'close', session }).catch(() =>
                      setText('无法确认终端退出')
                    )
                    setSession('')
                    setProject({
                      ...project,
                      sessions: project.sessions?.filter((s) => s.id !== session)
                    })
                  }}
                >
                  关闭终端
                </Button>
              ) : (
                ['shell', 'codex', 'claude', 'cursor', 'dsh'].map((program) => (
                  <Button
                    size="sm"
                    key={program}
                    disabled={busy}
                    onClick={() => void run('start', program)}
                  >
                    {program === 'shell' ? '终端' : program}
                  </Button>
                ))
              )}
            </div>
          )}
          {session && <div className="overflow-auto scrollbar-sleek" ref={element} />}
        </>
      )}
      <pre className="max-h-60 overflow-auto scrollbar-sleek text-xs whitespace-pre-wrap">
        {text}
      </pre>
    </div>
  )
}
function send(
  environmentId: string,
  code: string,
  params: Record<string, string | undefined>
): Promise<ProjectResult> {
  return callRuntimeRpc<ProjectResult>(
    { kind: 'environment', environmentId },
    'project.share',
    { ...params, code },
    {
      skipCompatibilityCheck: true,
      timeoutMs: 25000,
      ...(params.action === 'open' ? { responseTimeoutMs: 90000 } : {})
    }
  )
}
