import { attachGitRepo } from '../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { dismissSetupScriptPrompts } from '../../e2e/workspaces/sidebar/sidebar-setup-prompt'
import { revealTest } from './reveal-current'
import { withRestart, type RestartShell } from './restart'

export function versionRestart(seed?: (dir: string) => void) {
  return revealTest.extend<{ shell: RestartShell }>({
    shell: async ({ seededRepoPath }, provideFixture, info) => {
      await withRestart(
        info,
        async (shell) => {
          await dismissSetupScriptPrompts(shell.page)
          const repo = await attachGitRepo(shell.page, seededRepoPath)
          await shell.page.evaluate((primary) => {
            const state = window.__store!.getState()
            state.setActiveView('terminal')
            state.setGroupBy('repo')
            state.setActiveWorktree(primary)
          }, repo.primaryWorktreeId)
          await provideFixture(shell)
        },
        seed
      )
    },
    workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
  })
}
