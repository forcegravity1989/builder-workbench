import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const StatusBarItem = lazyZodSchema(() =>
  z.enum([
    'claude',
    'codex',
    'antigravity',
    'opencode-go',
    'kimi',
    'minimax',
    'grok',
    'cursor',
    'zcode',
    'muse',
    'ssh',
    'resource-usage',
    'ports',
    'quick-links',
    'gemini',
    'git-blame'
  ])
)

// Older clients still list the removed Gemini CLI usage item; drop it instead of rejecting their list.
export const StatusBarItems = lazyZodSchema(() => z.array(StatusBarItem))
