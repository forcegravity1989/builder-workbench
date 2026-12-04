import { CLAUDE_COMPATIBLE_LIFECYCLE_HOOK_PLAN } from '../claude/hooks/claude-managed-hook-events'
import { ClaudeHookService } from '../claude/hook-service'

export const codeagentHookService = new ClaudeHookService({
  agent: 'codeagent',
  source: 'codeagent',
  displayName: 'CodeAgent',
  settings: {
    configDirName: '.cac',
    scriptBaseName: 'codeagent-hook',
    usesWindowsCompatLauncher: true
  },
  hookPlan: CLAUDE_COMPATIBLE_LIFECYCLE_HOOK_PLAN
})
