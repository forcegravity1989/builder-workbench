import type { WelinkGatewayStatus } from '../../../shared/workbench/welink-project-bot'

// CLI bot evals build the same prompt without loading Electron's gateway dependencies.
type StateReader = (botId: string) => WelinkGatewayStatus['state'] | undefined
let readState: StateReader | undefined

export function registerWelinkPromptState(reader: StateReader): void {
  readState = reader
}

export function welinkPromptState(botId: string): ReturnType<StateReader> {
  return readState?.(botId)
}
