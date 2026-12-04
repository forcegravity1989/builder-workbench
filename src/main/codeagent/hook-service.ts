import type { ClaudeManagedHookPlan } from '../claude/hooks/claude-managed-hook-events'
import { ClaudeHookService } from '../claude/hook-service'

// Same lifecycle set CodeBuddy already installs into a Claude-compatible settings file.
const CODEAGENT_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'Stop',
  'StopFailure',
  'Notification'
] as const

const CODEAGENT_MANAGED_HOOK_PLAN: ClaudeManagedHookPlan = {
  install: CODEAGENT_HOOK_EVENTS.map((eventName) => ({ eventName, definition: {} })),
  retire: [],
  statusLine: 'leave'
}

export const codeagentHookService = new ClaudeHookService({
  agent: 'codeagent',
  source: 'codeagent',
  displayName: 'CodeAgent',
  settings: {
    configDirName: '.cac',
    scriptBaseName: 'codeagent-hook',
    usesWindowsCompatLauncher: true
  },
  hookPlan: CODEAGENT_MANAGED_HOOK_PLAN
})
