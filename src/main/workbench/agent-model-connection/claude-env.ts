export const CLAUDE_SMALL_FAST_MODEL_FIELD = 'ANTHROPIC_SMALL_FAST_MODEL'
export const CLAUDE_SUBAGENT_MODEL_FIELD = 'CLAUDE_CODE_SUBAGENT_MODEL'
export const CLAUDE_AUTO_MODE_MODEL_FIELD = 'CLAUDE_CODE_AUTO_MODE_MODEL'
export const CLAUDE_AUTO_MODE_SERVER_FIELD = 'CLAUDE_CODE_AUTO_MODE_SERVER'

const ORDERED_ENV_FIELDS = new Set([
  CLAUDE_SMALL_FAST_MODEL_FIELD,
  CLAUDE_AUTO_MODE_MODEL_FIELD,
  CLAUDE_AUTO_MODE_SERVER_FIELD,
  CLAUDE_SUBAGENT_MODEL_FIELD
])

export function isOrderedClaudeEnvField(path: string[]): boolean {
  return path.length === 2 && path[0] === 'env' && ORDERED_ENV_FIELDS.has(path[1])
}

export function claudeEnvInsertionIndex(key: string, keys: string[]): number {
  if (key === CLAUDE_SMALL_FAST_MODEL_FIELD) {
    const anchor = keys.indexOf('ANTHROPIC_MODEL')
    if (anchor !== -1) {
      return anchor + 1
    }
  }
  const successor = keys.findIndex((existing) => existing > key)
  return successor === -1 ? keys.length : successor
}
