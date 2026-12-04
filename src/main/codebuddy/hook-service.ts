import { CLAUDE_COMPATIBLE_LIFECYCLE_HOOK_PLAN } from '../claude/hooks/claude-managed-hook-events'
import { ClaudeHookService } from '../claude/hook-service'

export const codebuddyHookService = new ClaudeHookService({
  agent: 'codebuddy',
  source: 'codebuddy',
  displayName: 'CodeBuddy',
  settings: {
    configDirName: '.codebuddy',
    scriptBaseName: 'codebuddy-hook',
    // No `shell: 'powershell'`: CodeBuddy runs that as bare `pwsh`, absent on stock Windows (#27182).
    usesWindowsCompatLauncher: true
  },
  hookPlan: CLAUDE_COMPATIBLE_LIFECYCLE_HOOK_PLAN
})
