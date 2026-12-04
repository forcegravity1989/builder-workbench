import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const mockedHome = vi.hoisted(() => ({ value: '' }))

vi.mock('node:os', async () => {
  const actual = await vi.importActual('node:os')
  const osActual = actual as { homedir: () => string }
  return { ...(actual as object), homedir: () => mockedHome.value || osActual.homedir() }
})
import {
  claudeProjectBucketScopePrefixes,
  encodeClaudeProjectPath
} from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { codeagentProjectsDir } from '../ai-vault/discovery/session-scanner-roots'
import { parseClaudeSessionFile } from '../ai-vault/scanners/claude/session-scanner-primary-parsers'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { createHookListenerState } from '../../shared/agent-hook-listener/listener-state'
import { orderClaudeHook } from '../../shared/agent-hook-listener/providers/claude/lifecycle/claude-prompt-turn-order'
import { resolveHookSource } from '../../shared/agent-hook-listener/source-routing'
import { recognizeAgentProcessFromCommandLine } from '../../shared/agent-status/process/agent-process-recognition'
import { extractAgentProviderSession } from '../../shared/agent-session/lifecycle/agent-session-resume'
import { getAgentResumeArgv } from '../../shared/agent-launch/startup/agent-resume-argv'
import { buildAgentStartupPlan } from '../../shared/agent-launch/startup/tui-agent-startup'
import { TUI_AGENT_CONFIG } from '../../shared/agent-launch/catalog/tui-agent-config'
import { YOLO_TUI_AGENT_ARGS } from '../../shared/agent-launch/permissions/tui-agent-permissions'

describe('CodeAgentCLI launch and history contracts', () => {
  it('launches the interactive command and pastes a multiline prompt after start', () => {
    const prompt = 'line one\nline two'
    const plan = buildAgentStartupPlan({
      agent: 'codeagent',
      prompt,
      cmdOverrides: {},
      platform: 'win32'
    })
    expect(TUI_AGENT_CONFIG.codeagent.detectCmd).toBe('codeagent')
    expect(TUI_AGENT_CONFIG.codeagent.expectedProcess).toBe('codeagentcli')
    expect(TUI_AGENT_CONFIG.codeagent.promptInjectionMode).toBe('stdin-after-start')
    expect(plan?.launchCommand).toBe('codeagent')
    expect(plan?.followupPrompt).toBe(prompt)
    expect(plan?.expectedProcess).toBe('codeagentcli')
    expect(plan?.launchCommand.includes('--print')).toBe(false)
    expect(plan?.launchCommand.includes('--prompt')).toBe(false)
  })

  it('recognizes the CodeAgentCLI image and ignores a print-mode one-shot', () => {
    expect(recognizeAgentProcessFromCommandLine('codeagentcli.exe')?.agent).toBe('codeagent')
    expect(recognizeAgentProcessFromCommandLine('codeagentcli --print hello')).toBeNull()
    expect(YOLO_TUI_AGENT_ARGS.codeagent).toBe('--dangerously-skip-permissions')
  })

  it('resumes by session id and reads Claude-encoded project buckets', () => {
    expect(resolveHookSource('/hook/codeagent')).toBe('codeagent')
    const session = extractAgentProviderSession('codeagent', {
      session_id: 's1',
      transcript_path: 'C:\\Users\\a30030291\\.cac\\projects\\bucket\\s1.jsonl'
    })
    expect(session).toMatchObject({ key: 'session_id', id: 's1' })
    expect(getAgentResumeArgv('codeagent', session!)).toEqual(['codeagent', '--resume', 's1'])
    expect(claudeProjectBucketScopePrefixes('C:\\Users\\a30030291')).toContain('C--Users-a30030291')
  })

  it('treats a repeated prompt_id as a late prompt on the same turn', () => {
    const state = createHookListenerState()
    const payload = { session_id: 's1', prompt_id: '11111111-1111-4111-8111-111111111111' }
    orderClaudeHook(state, 'codeagent', 'pane', 'UserPromptSubmit', payload, {})
    orderClaudeHook(state, 'codeagent', 'pane', 'PreToolUse', { ...payload, tool_use_id: 't1' }, {})
    const late = orderClaudeHook(state, 'codeagent', 'pane', 'UserPromptSubmit', payload, {})
    expect(late?.eventName).toBe('UserPromptSubmit:late')
    expect(late?.opensTurn).toBe(false)
  })

  it('reads a CodeAgent transcript from ~/.cac and not from Claude’s projects dir', async () => {
    const home = await mkdtemp(join(tmpdir(), 'codeagent-home-'))
    const sessionId = '22222222-2222-4222-8222-222222222222'
    mockedHome.value = home
    try {
      const cwd = join(home, 'work')
      const bucket = encodeClaudeProjectPath(cwd)
      const sessionFile = join(home, '.cac', 'projects', bucket, `${sessionId}.jsonl`)
      const claudeFile = join(home, '.claude', 'projects', bucket, `${sessionId}.jsonl`)
      await mkdir(join(sessionFile, '..'), { recursive: true })
      await mkdir(join(claudeFile, '..'), { recursive: true })
      await writeFile(claudeFile, '')
      expect(codeagentProjectsDir()).toBe(join(home, '.cac', 'projects'))
      const options = { cwd, claudeProjectsDir: join(home, '.claude', 'projects') }
      expect(await resolveSessionFilePath('codeagent', sessionId, options)).toBeNull()
      const prompt = 'Read the session from History'
      await writeFile(
        sessionFile,
        JSON.stringify({ type: 'user', sessionId, cwd, message: { content: prompt } })
      )
      expect(await resolveSessionFilePath('codeagent', ` ${sessionId} `, options)).toBe(sessionFile)
      const subagentsDir = join(home, '.cac', 'projects', bucket, sessionId, 'subagents')
      await mkdir(subagentsDir, { recursive: true })
      await writeFile(join(subagentsDir, 'agent-a.jsonl'), '')
      const transcript = { path: sessionFile, mtimeMs: 0, modifiedAt: new Date(0).toISOString() }
      expect(
        await parseClaudeSessionFile(transcript, 'win32', undefined, 'codeagent')
      ).toMatchObject({
        agent: 'codeagent',
        sessionId,
        title: prompt,
        messageCount: 1,
        resumeCommand: expect.stringContaining(`codeagent --resume ""${sessionId}""`),
        subagentTranscriptCount: 0
      })
    } finally {
      mockedHome.value = ''
      await rm(home, { recursive: true, force: true })
    }
  })
})
