import { useCallback, useEffect, useRef, useState } from 'react'
import {
  agentConfigEnvConflictKeys,
  type AgentConfigAgent,
  type AgentConfigListResult,
  type AgentConfigReadResult,
  type AgentConfigWriteResult
} from '../../../../shared/agent-config'
import type { VersionMaterialResult } from '../../../../shared/workbench/version-material-request'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { cn } from '@/lib/class-names'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../ui/dialog'
import { SettingsBadge } from './form-controls/SettingsFormControls'

type AgentConfigFileEditorProps = {
  agentId: AgentConfigAgent
  agentLabel: string
  envOverride: Record<string, string>
  /** Local default runtime policy resolves to WSL: first phase edits host files only. */
  policyWsl: boolean
  onDirtyChange: (dirty: boolean) => void
}

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; result: AgentConfigListResult }

type ReadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; path: string; exists: boolean; content: string | null; managedRegion: boolean }
  | { kind: 'error'; code: string; message: string }

type SaveState =
  | { kind: 'saving' }
  | { kind: 'ok'; text: string }
  | { kind: 'err'; text: string; showReload?: boolean }

type PendingAction = { type: 'select'; fileId: string } | { type: 'reload' }

/** Always local: the editor only mounts on the local Agents pane, and the main
 *  process resolves every path from the allowlist plus the account snapshot. */
async function callAgentConfig<T>(method: string, params: unknown): Promise<T> {
  const result = await callRuntimeRpc<VersionMaterialResult<T>>({ kind: 'local' }, method, params)
  if (!result.ok) {
    throw new Error(result.error.message)
  }
  return result.value
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Main returns stable codes + English fallbacks (it stays electron-free and
 *  cannot localize). The renderer owns the copy: known domain codes map to the
 *  catalog; unrecognized system/native diagnostics pass through unchanged. */
function localizeMainMessage(
  code: string,
  fallback: string,
  position?: { line?: number; col?: number }
): string {
  switch (code) {
    case 'unknown-file':
      return translate(
        'auto.components.settings.AgentConfigFileEditor.unknownFile',
        'Unknown config file.'
      )
    case 'wsl-unsupported':
      return translate(
        'auto.components.settings.AgentConfigFileEditor.wslUnsupported',
        'Editing config files inside WSL is not supported in the first phase.'
      )
    case 'codex-managed-untrusted':
      return translate(
        'auto.components.settings.AgentConfigFileEditor.codexManagedUntrusted',
        'The selected Codex managed directory failed its ownership check. It is not edited, and Workbench does not fall back to the system directory.'
      )
    case 'codex-managed-indeterminate':
      return translate(
        'auto.components.settings.AgentConfigFileEditor.codexManagedIndeterminate',
        'The Codex managed directory is temporarily unreadable (possibly locked). Retry in a moment.'
      )
    case 'invalid-json':
      return position?.line != null && position?.col != null
        ? translate(
            'auto.components.settings.AgentConfigFileEditor.invalidJsonPos',
            'JSON syntax error at line {{line}}, column {{col}}.',
            { line: position.line, col: position.col }
          )
        : translate(
            'auto.components.settings.AgentConfigFileEditor.invalidJson',
            'JSON syntax error: the content could not be parsed. Check the syntax.'
          )
    case 'invalid-toml':
      return translate(
        'auto.components.settings.AgentConfigFileEditor.invalidToml',
        'TOML syntax error at line {{line}}, column {{col}}.',
        { line: position?.line, col: position?.col }
      )
    case 'invalid-yaml':
      return translate(
        'auto.components.settings.AgentConfigFileEditor.invalidYaml',
        'YAML syntax error at line {{line}}, column {{col}}.',
        { line: position?.line, col: position?.col }
      )
    default:
      return fallback
  }
}

function fileDescription(agentId: AgentConfigAgent, fileId: string, managed: boolean): string {
  if (agentId === 'claude') {
    return translate(
      'auto.components.settings.AgentConfigFileEditor.claudeSettingsDesc',
      'Claude Code user settings; the env block can hold ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN.'
    )
  }
  if (agentId === 'codex' && fileId === 'config.toml') {
    return managed
      ? translate(
          'auto.components.settings.AgentConfigFileEditor.codexConfigManagedDesc',
          'Codex main config (selected managed account directory).'
        )
      : translate(
          'auto.components.settings.AgentConfigFileEditor.codexConfigSystemDesc',
          'Codex main config (system directory). When a session launches with a managed account, Orca mirrors this file into the session runtime directory.'
        )
  }
  if (agentId === 'codex') {
    return translate(
      'auto.components.settings.AgentConfigFileEditor.codexAuthDesc',
      'Codex credentials. OPENAI_API_KEY is used for API-key access; sign-in credentials are maintained by the tool itself.'
    )
  }
  if (fileId === 'cordis.patch.yml') {
    return translate(
      'auto.components.settings.AgentConfigFileEditor.dshPatchDesc',
      'DSH patch config (top-level sequence). The orca-managed-dsh-hooks marked region is rewritten by Orca on install; edit outside the markers.'
    )
  }
  return translate(
    'auto.components.settings.AgentConfigFileEditor.dshCredentialsDesc',
    'DSH local credentials (version: 1 + refs: mapping). The tool watches this file and hot-reloads on save; only YAML syntax is validated here.'
  )
}

export function AgentConfigFileEditor({
  agentId,
  agentLabel,
  envOverride,
  policyWsl,
  onDirtyChange
}: AgentConfigFileEditorProps): React.JSX.Element {
  const [listState, setListState] = useState<ListState>({ kind: 'loading' })
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null)
  const [readState, setReadState] = useState<ReadState>({ kind: 'idle' })
  const [draft, setDraft] = useState<string | null>(null)
  const [baseline, setBaseline] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const readSeq = useRef(0)

  const isDirty = selectedFileId !== null && draft !== null && draft !== (baseline ?? '')
  const saving = saveState?.kind === 'saving'

  const onDirtyChangeRef = useRef(onDirtyChange)
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange
  }, [onDirtyChange])
  useEffect(() => {
    onDirtyChangeRef.current(isDirty)
  }, [isDirty])
  useEffect(() => () => onDirtyChangeRef.current(false), [])

  const loadList = useCallback(async (): Promise<void> => {
    setListState({ kind: 'loading' })
    try {
      const result = await callAgentConfig<AgentConfigListResult>('workbench.agent-config.list', {
        agent: agentId
      })
      setListState({ kind: 'ready', result })
    } catch (error) {
      setListState({ kind: 'error', message: errorMessage(error) })
    }
  }, [agentId])

  useEffect(() => {
    if (!policyWsl) {
      void loadList()
    }
  }, [policyWsl, loadList])

  const markFileExists = useCallback((fileId: string, exists: boolean): void => {
    setListState((previous) =>
      previous.kind === 'ready' && previous.result.support === 'ok'
        ? {
            ...previous,
            result: {
              ...previous.result,
              files: previous.result.files.map((file) =>
                file.id === fileId ? { ...file, exists } : file
              )
            }
          }
        : previous
    )
  }, [])

  const loadFile = useCallback(
    async (fileId: string): Promise<boolean> => {
      const seq = ++readSeq.current
      setSelectedFileId(fileId)
      setReadState({ kind: 'loading' })
      setSaveState(null)
      try {
        const result = await callAgentConfig<AgentConfigReadResult>('workbench.agent-config.read', {
          agent: agentId,
          fileId
        })
        if (seq !== readSeq.current) {
          return false
        }
        if (result.status === 'ok') {
          setReadState({
            kind: 'ok',
            path: result.path,
            exists: result.exists,
            content: result.content,
            managedRegion: result.managedRegion
          })
          setBaseline(result.content)
          setDraft(result.content ?? '')
          markFileExists(fileId, result.exists)
          return true
        }
        setReadState({ kind: 'error', code: result.code, message: result.message })
        setBaseline(null)
        setDraft(null)
        return false
      } catch (error) {
        if (seq !== readSeq.current) {
          return false
        }
        setReadState({ kind: 'error', code: 'io-failed', message: errorMessage(error) })
        setBaseline(null)
        setDraft(null)
        return false
      }
    },
    [agentId, markFileExists]
  )

  const reload = useCallback(async (): Promise<void> => {
    if (!selectedFileId) {
      return
    }
    const ok = await loadFile(selectedFileId)
    if (ok) {
      setSaveState({
        kind: 'ok',
        text: translate(
          'auto.components.settings.AgentConfigFileEditor.reloaded',
          'Disk content reloaded'
        )
      })
    }
  }, [selectedFileId, loadFile])

  const requestSelect = (fileId: string): void => {
    if (fileId === selectedFileId) {
      return
    }
    if (isDirty) {
      setPendingAction({ type: 'select', fileId })
      return
    }
    void loadFile(fileId)
  }

  const requestReload = (): void => {
    if (isDirty) {
      setPendingAction({ type: 'reload' })
      return
    }
    void reload()
  }

  const confirmPending = (): void => {
    const action = pendingAction
    setPendingAction(null)
    if (!action) {
      return
    }
    if (action.type === 'select') {
      void loadFile(action.fileId)
    } else {
      void reload()
    }
  }

  const save = async (): Promise<void> => {
    if (!selectedFileId || draft === null || saving || !isDirty) {
      return
    }
    // Capture the read sequence and the exact draft sent. loadFile bumps readSeq
    // on every switch/reload, so a changed seq after the await means this response
    // is stale and must not clobber the now-current file's draft/baseline.
    const seq = readSeq.current
    const fileId = selectedFileId
    const sentDraft = draft
    setSaveState({ kind: 'saving' })
    try {
      const result = await callAgentConfig<AgentConfigWriteResult>('workbench.agent-config.write', {
        agent: agentId,
        fileId,
        content: sentDraft,
        baseContent: baseline
      })
      if (result.status === 'saved') {
        // The file really was written, so its existence badge is correct even if
        // the user has since switched away.
        markFileExists(fileId, true)
      }
      if (seq !== readSeq.current) {
        return
      }
      if (result.status === 'saved') {
        setBaseline(result.content)
        // Keep edits the user made while the write was in flight; only adopt the
        // readback when the draft is still exactly what was sent.
        setDraft((current) => (current === sentDraft ? result.content : current))
        setSaveState({
          kind: 'ok',
          text: translate(
            'auto.components.settings.AgentConfigFileEditor.saved',
            'Saved · takes effect in new sessions'
          )
        })
      } else if (result.status === 'invalid') {
        setSaveState({
          kind: 'err',
          text: localizeMainMessage(result.code, result.message, {
            line: result.line,
            col: result.col
          })
        })
      } else if (result.status === 'conflict') {
        setSaveState({
          kind: 'err',
          text: translate(
            'auto.components.settings.AgentConfigFileEditor.conflict',
            'The file was modified externally; the save was blocked and nothing was written to disk.'
          ),
          showReload: true
        })
      } else {
        setSaveState({ kind: 'err', text: localizeMainMessage(result.code, result.message) })
      }
    } catch (error) {
      if (seq !== readSeq.current) {
        return
      }
      setSaveState({ kind: 'err', text: errorMessage(error) })
    }
  }

  const existsBadge = (exists: boolean | null): React.JSX.Element => (
    <SettingsBadge tone={exists === true ? 'accent' : 'muted'}>
      {exists === null
        ? translate('auto.components.settings.AgentConfigFileEditor.unknown', 'Unknown')
        : exists
          ? translate('auto.components.settings.AgentConfigFileEditor.exists', 'Exists')
          : translate('auto.components.settings.AgentConfigFileEditor.missing', 'Missing')}
    </SettingsBadge>
  )

  const unsupportedNote = (text: string): React.JSX.Element => (
    <div className="rounded-md border border-dashed border-border px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
      {text}
    </div>
  )

  const errorBox = (message: string, onRetry: () => void): React.JSX.Element => (
    <div className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
      <span className="min-w-0 flex-1">{message}</span>
      <Button type="button" variant="secondary" size="xs" onClick={onRetry}>
        {translate('auto.components.settings.AgentConfigFileEditor.retry', 'Retry')}
      </Button>
    </div>
  )

  const renderEditor = (): React.JSX.Element => {
    if (!selectedFileId) {
      return (
        <p className="text-[11px] text-muted-foreground">
          {translate(
            'auto.components.settings.AgentConfigFileEditor.selectFileHint',
            'Select a file above to start editing.'
          )}
        </p>
      )
    }
    if (readState.kind === 'loading' || readState.kind === 'idle') {
      return (
        <p className="text-[11px] text-muted-foreground">
          {translate('auto.components.settings.AgentConfigFileEditor.loadingFile', 'Reading file…')}
        </p>
      )
    }
    if (readState.kind === 'error') {
      return errorBox(
        localizeMainMessage(readState.code, readState.message),
        () => void loadFile(selectedFileId)
      )
    }
    const listResult = listState.kind === 'ready' ? listState.result : null
    const managed = listResult?.support === 'ok' ? listResult.managed : false
    const conflictKeys = agentConfigEnvConflictKeys(agentId, selectedFileId).filter((key) =>
      Object.hasOwn(envOverride, key)
    )
    const showMarkerNote =
      agentId === 'dsh' && selectedFileId === 'cordis.patch.yml' && readState.managedRegion
    return (
      <div className="grid gap-2 rounded-lg border border-border bg-card p-2.5">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono font-semibold">{selectedFileId}</span>
          {existsBadge(readState.exists)}
          <span
            className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground"
            title={readState.path}
          >
            {readState.path}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {fileDescription(agentId, selectedFileId, managed)}
        </p>
        {conflictKeys.length > 0 && (
          <div className="rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
            {translate(
              'auto.components.settings.AgentConfigFileEditor.envConflict',
              'Agent default environment sets {{keys}}; launch environment variables take precedence over same-named values in this file.',
              { keys: conflictKeys.join(', ') }
            )}
          </div>
        )}
        {showMarkerNote && (
          <div className="rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
            {translate(
              'auto.components.settings.AgentConfigFileEditor.dshMarkerNote',
              'The marked region is rewritten by Orca on install; do not remove the markers.'
            )}
          </div>
        )}
        {!readState.exists && (
          <div className="rounded-md bg-muted px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
            {translate(
              'auto.components.settings.AgentConfigFileEditor.missingNote',
              'The file does not exist; saving creates it (including parent directories). New files are readable and writable only by the current user.'
            )}
          </div>
        )}
        <textarea
          value={draft ?? ''}
          onChange={(event) => {
            setDraft(event.target.value)
            if (saveState && saveState.kind !== 'saving') {
              setSaveState(null)
            }
          }}
          spellCheck={false}
          aria-label={translate(
            'auto.components.settings.AgentConfigFileEditor.editAria',
            'Edit {{file}}',
            { file: selectedFileId }
          )}
          className="min-h-[220px] w-full resize-y rounded-md border border-border bg-background px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground [tab-size:2] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring/50"
        />
        <div className="flex items-center gap-2.5">
          <Button type="button" size="xs" disabled={!isDirty || saving} onClick={() => void save()}>
            {translate('auto.components.settings.AgentConfigFileEditor.save', 'Save')}
          </Button>
          {saveState?.kind === 'err' && saveState.showReload && (
            <Button type="button" variant="secondary" size="xs" onClick={requestReload}>
              {translate('auto.components.settings.AgentConfigFileEditor.reload', 'Reload')}
            </Button>
          )}
          <span
            role="status"
            className={cn(
              'text-xs',
              saveState?.kind === 'ok' && 'text-emerald-700 dark:text-emerald-300',
              saveState?.kind === 'err' && 'text-destructive'
            )}
          >
            {saveState?.kind === 'saving'
              ? translate('auto.components.settings.AgentConfigFileEditor.saving', 'Saving…')
              : saveState
                ? saveState.text
                : ''}
          </span>
        </div>
      </div>
    )
  }

  const renderListBody = (): React.JSX.Element => {
    if (listState.kind === 'loading') {
      return (
        <p className="text-[11px] text-muted-foreground">
          {translate(
            'auto.components.settings.AgentConfigFileEditor.loadingList',
            'Reading file list…'
          )}
        </p>
      )
    }
    if (listState.kind === 'error') {
      return errorBox(listState.message, () => void loadList())
    }
    const result = listState.result
    if (result.support === 'wsl-unsupported') {
      return unsupportedNote(
        translate(
          'auto.components.settings.AgentConfigFileEditor.wslAccount',
          'The selected {{agent}} managed account runs in WSL. Editing config files inside WSL is not supported in the first phase; use a local (Windows) account directory or edit inside WSL.',
          { agent: agentLabel }
        )
      )
    }
    if (result.support === 'unavailable') {
      return unsupportedNote(localizeMainMessage(result.code, result.reason))
    }
    return (
      <>
        <div className="grid gap-1">
          {result.files.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => requestSelect(file.id)}
              aria-current={selectedFileId === file.id}
              className={cn(
                'flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs transition-colors',
                selectedFileId === file.id
                  ? 'border-border bg-card'
                  : 'border-transparent hover:bg-muted/60'
              )}
            >
              <span className="font-mono font-semibold">{file.id}</span>
              {existsBadge(file.exists)}
              <span
                className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground"
                title={file.path}
              >
                {file.path}
              </span>
            </button>
          ))}
        </div>
        {renderEditor()}
      </>
    )
  }

  return (
    <div className="mt-2 grid gap-2">
      <span className="text-xs text-muted-foreground">
        {translate('auto.components.settings.AgentConfigFileEditor.configFiles', 'Config files')}
      </span>
      {policyWsl
        ? unsupportedNote(
            translate(
              'auto.components.settings.AgentConfigFileEditor.wslPolicy',
              'The local default runtime is WSL. Editing config files inside WSL is not supported in the first phase; switch to the local (Windows) runtime or edit inside WSL.'
            )
          )
        : renderListBody()}
      <Dialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null)
          }
        }}
      >
        <DialogContent showCloseButton={false} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {translate(
                'auto.components.settings.AgentConfigFileEditor.discardTitle',
                'Discard unsaved changes?'
              )}
            </DialogTitle>
            <DialogDescription>
              {translate(
                'auto.components.settings.AgentConfigFileEditor.discardDescription',
                'The config file draft has not been saved; leaving discards it.'
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPendingAction(null)}
            >
              {translate('auto.components.settings.AgentConfigFileEditor.cancel', 'Cancel')}
            </Button>
            <Button type="button" size="sm" onClick={confirmPending}>
              {translate(
                'auto.components.settings.AgentConfigFileEditor.discard',
                'Discard changes'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
