import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parse as parseToml, TomlError } from 'smol-toml'
import { parseAllDocuments } from 'yaml'
import {
  AGENT_CONFIG_FILES,
  agentConfigFileSpec,
  type AgentConfigAgent,
  type AgentConfigFormat,
  type AgentConfigInvalidCode,
  type AgentConfigListResult,
  type AgentConfigReadResult,
  type AgentConfigWriteResult
} from '../../shared/agent-config'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { writeFileAtomicallyIfUnchanged } from '../filesystem/atomic-file-publication'
import { findManagedDshPatchRegion } from '../dsh/dsh-home-patch'
import { resolveAgentConfigDir, type AgentConfigAccountsSnapshot } from './resolve'

/** Observed existence: a definitive absence is `false`, a present file is `true`,
 *  and an unreadable/locked path is `null` (Unknown) — never folded into missing. */
function observeExistence(path: string): boolean | null {
  try {
    statSync(path)
    return true
  } catch (error) {
    return isDefinitiveAbsence(error) ? false : null
  }
}

export function listAgentConfigFiles(
  agent: AgentConfigAgent,
  snapshot: AgentConfigAccountsSnapshot
): AgentConfigListResult {
  const resolution = resolveAgentConfigDir(agent, snapshot)
  if (resolution.support !== 'ok') {
    return resolution
  }
  return {
    support: 'ok',
    dir: resolution.dir,
    managed: resolution.managed,
    files: AGENT_CONFIG_FILES[agent].map((spec) => {
      const path = join(resolution.dir, spec.id)
      return { id: spec.id, format: spec.format, path, exists: observeExistence(path) }
    })
  }
}

export function readAgentConfigFile(
  agent: AgentConfigAgent,
  fileId: string,
  snapshot: AgentConfigAccountsSnapshot
): AgentConfigReadResult {
  const located = locateFile(agent, fileId, snapshot)
  if ('status' in located) {
    return located
  }
  try {
    const content = readFileSync(located.path, 'utf-8')
    return {
      status: 'ok',
      path: located.path,
      exists: true,
      content,
      managedRegion: hasManagedDshRegion(agent, fileId, content)
    }
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return {
        status: 'ok',
        path: located.path,
        exists: false,
        content: null,
        managedRegion: false
      }
    }
    return { status: 'error', ...fsErrorFields(error) }
  }
}

/** Reuse the native region detector rather than duplicating its marker token:
 *  the note tracks Orca's own markers even if they are ever reworded. */
function hasManagedDshRegion(agent: AgentConfigAgent, fileId: string, content: string): boolean {
  return (
    agent === 'dsh' && fileId === 'cordis.patch.yml' && findManagedDshPatchRegion(content) !== null
  )
}

export function writeAgentConfigFile(
  params: { agent: AgentConfigAgent; fileId: string; content: string; baseContent: string | null },
  snapshot: AgentConfigAccountsSnapshot
): AgentConfigWriteResult {
  const located = locateFile(params.agent, params.fileId, snapshot)
  if ('status' in located) {
    return located
  }
  const invalid = validateAgentConfigContent(located.format, params.content)
  if (invalid) {
    return { status: 'invalid', ...invalid }
  }
  try {
    // Existing files keep their permissions; newly created ones are owner-only.
    let mode = 0o600
    try {
      mode = statSync(located.path).mode & 0o777
    } catch {
      // Absent or unreadable stat: fall through with the create-only default.
    }
    mkdirSync(dirname(located.path), { recursive: true })
    const written = writeFileAtomicallyIfUnchanged(
      located.path,
      params.baseContent,
      params.content,
      { mode }
    )
    if (!written) {
      return { status: 'conflict' }
    }
    const content = readFileSync(located.path, 'utf-8')
    return { status: 'saved', path: located.path, content }
  } catch (error) {
    return { status: 'error', ...fsErrorFields(error) }
  }
}

function locateFile(
  agent: AgentConfigAgent,
  fileId: string,
  snapshot: AgentConfigAccountsSnapshot
):
  | { path: string; format: AgentConfigFormat }
  | { status: 'error'; code: string; message: string } {
  const spec = agentConfigFileSpec(agent, fileId)
  if (!spec) {
    return { status: 'error', code: 'unknown-file', message: 'Unknown config file.' }
  }
  const resolution = resolveAgentConfigDir(agent, snapshot)
  if (resolution.support === 'wsl-unsupported') {
    return {
      status: 'error',
      code: 'wsl-unsupported',
      message: 'Editing config files inside WSL is not supported in the first phase.'
    }
  }
  if (resolution.support === 'unavailable') {
    return { status: 'error', code: resolution.code, message: resolution.reason }
  }
  return { path: join(resolution.dir, spec.id), format: spec.format }
}

type ValidationFailure = {
  code: AgentConfigInvalidCode
  message: string
  line?: number
  col?: number
}

/** Syntax-only validation. Messages carry line/column but never quote file
 *  content: these files hold API keys and must not leak into logs or traces.
 *  English fallbacks only — the renderer localizes by code. */
export function validateAgentConfigContent(
  format: AgentConfigFormat,
  content: string
): ValidationFailure | null {
  if (format === 'json') {
    try {
      JSON.parse(content)
      return null
    } catch (error) {
      const pos = jsonErrorPosition(error, content)
      return pos
        ? {
            code: 'invalid-json',
            message: `JSON syntax error at line ${pos.line}, column ${pos.col}.`,
            line: pos.line,
            col: pos.col
          }
        : {
            code: 'invalid-json',
            message: 'JSON syntax error: the content could not be parsed. Check the syntax.'
          }
    }
  }
  if (format === 'toml') {
    try {
      parseToml(content)
      return null
    } catch (error) {
      return error instanceof TomlError
        ? {
            code: 'invalid-toml',
            message: `TOML syntax error at line ${error.line}, column ${error.column}.`,
            line: error.line,
            col: error.column
          }
        : {
            code: 'invalid-toml',
            message: 'TOML syntax error: the content could not be parsed. Check the syntax.'
          }
    }
  }
  // YAML: a user-owned file may be a legal multi-document stream (`---` separators).
  // parseAllDocuments collects per-document syntax errors instead of rejecting the
  // whole stream, so only genuinely malformed YAML blocks the save.
  try {
    for (const doc of parseAllDocuments(content)) {
      const error = doc.errors[0]
      if (!error) {
        continue
      }
      const pos = error.linePos?.[0]
      return pos
        ? {
            code: 'invalid-yaml',
            message: `YAML syntax error at line ${pos.line}, column ${pos.col}.`,
            line: pos.line,
            col: pos.col
          }
        : {
            code: 'invalid-yaml',
            message: 'YAML syntax error: the content could not be parsed. Check the syntax.'
          }
    }
    return null
  } catch {
    return {
      code: 'invalid-yaml',
      message: 'YAML syntax error: the content could not be parsed. Check the syntax.'
    }
  }
}

/** Best-effort, secret-safe JSON position: extract only numbers from the engine
 *  message (never its content snippet) and map a byte offset to line/column. */
function jsonErrorPosition(error: unknown, content: string): { line: number; col: number } | null {
  const message = error instanceof Error ? error.message : ''
  const lineCol = /line (\d+) column (\d+)/.exec(message)
  if (lineCol) {
    return { line: Number(lineCol[1]), col: Number(lineCol[2]) }
  }
  const offset = /at position (\d+)/.exec(message)
  if (offset) {
    const pos = Number(offset[1])
    const before = content.slice(0, pos)
    return { line: before.split('\n').length, col: pos - before.lastIndexOf('\n') }
  }
  return null
}

function fsErrorFields(error: unknown): { code: string; message: string } {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return {
    code: typeof code === 'string' ? code : 'io-failed',
    message: error instanceof Error ? error.message : String(error)
  }
}
