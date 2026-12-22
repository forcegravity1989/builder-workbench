import { HostCombobox } from '../host-picker/HostCombobox'
import { translate } from '@/i18n/i18n'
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
          setError(
            translate(
              'auto.components.settings.ProjectSharing.loadError',
              'Could not load project permissions'
            )
          )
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
      <h3 className="font-medium">
        {translate('auto.components.settings.ProjectSharing.share', 'Share a project')}
      </h3>
      <p className="text-muted-foreground text-xs">
        {translate(
          'auto.components.settings.ProjectSharing.warning',
          'Team access to the entire computer is paused. Ask members to upgrade and connect through the team link, then grant access per project. Hidden files are included. Remove secrets first. Full access changes local files directly. Review modified scripts and Git settings before using them.'
        )}
      </p>
      <input
        className={`${field} w-full`}
        list="local-share-projects"
        placeholder={translate(
          'auto.components.settings.ProjectSharing.directory',
          'Choose a local project or enter its full path'
        )}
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
          aria-label={translate('auto.components.settings.ProjectSharing.member', 'Member')}
          className={field}
          value={deviceId}
          onChange={(e) => setDevice(e.target.value)}
        >
          <option value="">
            {translate('auto.components.settings.ProjectSharing.chooseMember', 'Choose a member')}
          </option>
          {members.map((g) => (
            <option key={g.deviceId} value={g.deviceId}>
              {g.name} · {g.teamBinding?.memberId} · {g.projectFingerprint}
            </option>
          ))}
        </select>
        <select
          aria-label={translate(
            'auto.components.settings.ProjectSharing.permission',
            'Project access'
          )}
          className={field}
          value={mode}
          onChange={(e) => setMode(e.target.value === 'full' ? 'full' : 'read')}
        >
          <option value="read">
            {translate('auto.components.settings.ProjectSharing.read', 'Read-only')}
          </option>
          <option value="full">
            {translate('auto.components.settings.ProjectSharing.full', 'Full access')}
          </option>
        </select>
        <Button
          size="sm"
          disabled={!root || !deviceId || busy}
          onClick={() => void edit({ action: 'grant', root, deviceId, mode })}
        >
          {translate(
            'auto.components.settings.ProjectSharing.grant',
            'Grant access and issue a new code'
          )}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === 'read'
          ? translate(
              'auto.components.settings.ProjectSharing.readHint',
              'Members can only browse, preview and search files.'
            )
          : translate(
              'auto.components.settings.ProjectSharing.fullHint',
              'Members can change and delete local files, run terminals and use agents. Review edited scripts before running them. Only grant this to trusted members.'
            )}{' '}
        {translate(
          'auto.components.settings.ProjectSharing.restart',
          'Granting access again ends this member’s sessions in the project.'
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {settings.code && (
        <div className="rounded border p-2">
          {translate(
            'auto.components.settings.ProjectSharing.privateCode',
            'Send this code privately to the selected member. It cannot be viewed again after closing.'
          )}
          <input
            aria-label={translate(
              'auto.components.settings.ProjectSharing.code',
              'Project access code'
            )}
            className={`${field} w-full`}
            readOnly
            onFocus={(e) => e.target.select()}
            value={settings.code}
          />
          <Button size="sm" onClick={() => setSettings({ grants: settings.grants })}>
            {translate('auto.components.settings.ProjectSharing.hide', 'Hide code')}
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
          {translate('auto.components.settings.ProjectSharing.stop', 'Stop sharing this project')}
        </Button>
      )}
      {settings.grants.map((g) => (
        <div key={g.id} className="flex items-center gap-2">
          <span className="flex-1 break-all">
            {g.root} · {members.find((m) => m.deviceId === g.deviceId)?.name ?? g.deviceId} ·{' '}
            {g.mode === 'full'
              ? translate('auto.components.settings.ProjectSharing.full', 'Full access')
              : translate('auto.components.settings.ProjectSharing.read', 'Read-only')}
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
            {translate('auto.components.settings.ProjectSharing.edit', 'Edit')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void edit({ action: 'remove', id: g.id })}
          >
            {translate('auto.components.settings.ProjectSharing.remove', 'Remove')}
          </Button>
        </div>
      ))}
      <h3 className="font-medium">
        {translate('auto.components.settings.ProjectSharing.access', 'Access a shared project')}
      </h3>
      <HostCombobox
        value={host}
        onChange={setHost}
        ariaLabel={translate('auto.components.settings.ProjectSharing.hosts', 'Connected hosts')}
        placeholder={translate(
          'auto.components.settings.ProjectSharing.chooseHost',
          'Choose a paired host'
        )}
        options={hosts.map((h) => ({ id: h.id, label: h.name }))}
      />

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
      setText(
        translate(
          'auto.components.settings.ProjectSharing.denied',
          'Request denied or host unavailable. Check the grant, path and sandbox status.'
        )
      )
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
          setText(
            translate(
              'auto.components.settings.ProjectSharing.exited',
              'Terminal exited. Check that shared tools are installed.'
            )
          )
          return
        }
        timer = setTimeout(() => void poll(), 120)
      } catch {
        if (active) {
          setSession('')
          setText(
            translate(
              'auto.components.settings.ProjectSharing.disconnected',
              'Disconnected or permissions changed.'
            )
          )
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
            placeholder={translate(
              'auto.components.settings.ProjectSharing.code',
              'Project access code'
            )}
            value={code}
            onChange={(e) => setCode(e.target.value.trim())}
          />
          <Button size="sm" disabled={busy || code.length !== 64} onClick={() => void run('open')}>
            {translate('auto.components.settings.ProjectSharing.open', 'Open project')}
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
            {translate('auto.components.settings.ProjectSharing.close', 'Close project')}
          </Button>
          <span>
            {translate(
              'auto.components.settings.ProjectSharing.reconnect',
              'Reconnect to the terminal with the same code within 30 seconds of disconnecting'
            )}
          </span>
          <div>
            {project.name} ·{' '}
            {project.mode === 'read'
              ? translate('auto.components.settings.ProjectSharing.read', 'Read-only')
              : translate('auto.components.settings.ProjectSharing.full', 'Full access')}
          </div>
          <input
            className={`${field} w-full`}
            placeholder={translate(
              'auto.components.settings.ProjectSharing.path',
              'Relative path (leave blank for project root)'
            )}
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void run('browse')}>
              {translate('auto.components.settings.ProjectSharing.browse', 'Browse')}
            </Button>
            <Button size="sm" disabled={busy || !path} onClick={() => void run('read')}>
              {translate('auto.components.settings.ProjectSharing.preview', 'Preview')}
            </Button>
            <input
              className={field}
              placeholder={translate(
                'auto.components.settings.ProjectSharing.query',
                'Search file contents'
              )}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button size="sm" disabled={busy || !query} onClick={() => void run('search')}>
              {translate('auto.components.settings.ProjectSharing.search', 'Search')}
            </Button>
          </div>
          {!session &&
            project.sessions?.map((s) => (
              <Button size="sm" key={s.id} onClick={() => setSession(s.id)}>
                {translate('auto.components.settings.ProjectSharing.resume', 'Resume')} {s.program}
              </Button>
            ))}
          {project.mode === 'full' && (
            <div className="flex flex-wrap gap-1">
              {session ? (
                <Button
                  size="sm"
                  onClick={() => {
                    void send(host, code, { action: 'close', session }).catch(() =>
                      setText(
                        translate(
                          'auto.components.settings.ProjectSharing.closeFailed',
                          'Could not confirm terminal exit'
                        )
                      )
                    )
                    setSession('')
                    setProject({
                      ...project,
                      sessions: project.sessions?.filter((s) => s.id !== session)
                    })
                  }}
                >
                  {translate(
                    'auto.components.settings.ProjectSharing.closeTerminal',
                    'Close terminal'
                  )}
                </Button>
              ) : (
                ['shell', 'codex', 'claude', 'cursor', 'dsh'].map((program) => (
                  <Button
                    size="sm"
                    key={program}
                    disabled={busy}
                    onClick={() => void run('start', program)}
                  >
                    {program === 'shell'
                      ? translate('auto.components.settings.ProjectSharing.terminal', 'Terminal')
                      : program}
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
