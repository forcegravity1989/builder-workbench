import { existsSync } from 'node:fs'
import path from 'node:path'
import { installClaudeStubForGolden } from '../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { projectTest } from './project-links'

export const botProviderTest = projectTest.extend<{
  stub: ReturnType<typeof installClaudeStubForGolden>
}>({
  stub: async ({ projects }, provide) =>
    provide(installClaudeStubForGolden(path.dirname(projects.A))),
  launchEnv: async ({ stub }, provide) => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    const dirs = (process.env[key] ?? '')
      .split(path.delimiter)
      .filter(
        (dir) =>
          path.isAbsolute(dir) &&
          !dir.includes('%') &&
          !['', '.cmd', '.exe', '.ps1', '.bat', '.com'].some((ext) =>
            existsSync(path.join(dir, `claude${ext}`))
          )
      )
    await provide({
      [key]: [stub.binDir, ...dirs].join(path.delimiter),
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
    })
  }
})
