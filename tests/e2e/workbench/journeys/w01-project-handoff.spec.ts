import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { readDirectionResult, runDirectionJourney } from '../../app-fixtures/workbench-direction'
import { test as baseTest, expect } from '../../app-fixtures/workbench-app'
import { getGoldenStubAgentLaunchEnv } from '../../app-fixtures/golden-stub-agent'
import { emitCodexHookStatus, readHookEndpoint } from '../../app-fixtures/agent-hook-endpoint'
import { ensureTerminalVisible } from '../../desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../terminal/input/terminal-active-pane'
import { writeWindowsCliLaunchers } from '../../app-fixtures/windows-cli-launchers'

const test = baseTest.extend({
  launchEnv: async ({ launchEnv }, provide, testInfo) => {
    const bin = testInfo.outputPath('isolated-gh')
    mkdirSync(bin, { recursive: true })
    const log = path.join(bin, 'calls.txt')
    writeFileSync(log, '')
    const stub = `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
if (args.includes('user/starred/stablyai/orca')) {
  appendFileSync(process.env.BW_TEST_GH_CALL_LOG, 'orca-star\\n')
  process.exit(1)
}
if (args[0] === 'api' && args[1] === 'user') {
  appendFileSync(process.env.BW_TEST_GH_CALL_LOG, 'viewer\\n')
  console.log(JSON.stringify({ login: 'bw-e2e-viewer' }))
  process.exit(0)
}
if (args[0] === '--version') {
  console.log('gh version 2.50.0')
  process.exit(0)
}
process.exit(1)
`
    if (process.platform === 'win32') {
      writeFileSync(path.join(bin, 'gh-fixture.cjs'), stub)
      writeWindowsCliLaunchers(bin, ['gh'])
    } else {
      writeFileSync(path.join(bin, 'gh'), stub, { mode: 0o755 })
    }
    const env = { ...launchEnv, ...getGoldenStubAgentLaunchEnv() }
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
    await provide({
      ...env,
      [pathKey]: [bin, env[pathKey] ?? ''].join(path.delimiter),
      BW_TEST_GH_CALL_LOG: log
    })
  }
})

test.use({
  workbenchAppExtraEnv: {
    WORKBENCH_SHELL: '1',
    VITE_WORKBENCH_SHELL: '1',
    ORCA_PRODUCT_NAME: 'Workbench'
  }
})

test.describe('BW first-run project handoff', () => {
  test.use({ dismissOnboarding: false, seedTestRepo: false })

  test('hands off the first project, agrees on direction and prepares milestone review', async ({
    electronApp,
    seededRepoPath,
    workbenchPage
  }, testInfo) => {
    // Why: one Electron session covers first launch, Git checkout, direction setup and milestone review on CI.
    test.setTimeout(300_000)
    const onboarding = workbenchPage.locator('[data-onboarding-modal]')
    const title = onboarding.getByRole('heading', { level: 1 })
    const next = onboarding.locator('footer').getByRole('button', { name: /^(Continue|继续)/ })
    await expect(title).toHaveText(/How do you want to work with agents|如何.*智能体/)
    await electronApp.evaluate(({ ipcMain }) => {
      // Adding a second handler would throw. Check registration without invoking GitHub.
      for (const channel of [
        'gh:checkOrcaStarred',
        'gh:starOrca',
        'star-nag:onboardingCompleted'
      ]) {
        ipcMain.handle(channel, () => undefined)
        ipcMain.removeHandler(channel)
      }
    })
    await onboarding.getByRole('radio', { name: /^(Terminal|终端)(?:\s|$)/ }).click()
    await next.click()
    await expect(title).toHaveText('W3 账户')
    await next.click()
    await expect(title).toHaveText('选择默认智能体')
    // The host determines whether permissions and terminal setup are shown.
    for (let step = 0; step < 6 && (await title.innerText()) !== '添加项目'; step++) {
      const previousTitle = await title.innerText()
      await next.click()
      await expect(title).not.toHaveText(previousTitle)
    }
    await expect(title).toHaveText('添加项目')
    await expect(
      onboarding.locator('fieldset').getByRole('button', { name: '添加项目', exact: true })
    ).toBeVisible()
    await expect(onboarding.getByText(/包含多个项目的文件夹/)).toBeVisible()
    await next.click()
    await expect(title).toHaveText('团队设置')
    await expect(onboarding.getByText(/WeLink PL 群/)).toBeVisible()
    await onboarding.getByRole('button', { name: /^(Go to workspace|去工作区)/ }).click()
    await expect(onboarding).toBeHidden()

    await expect(
      workbenchPage.getByText(/Add a project to get started|添加一个项目即可开始/i)
    ).toBeVisible()
    const tour = workbenchPage.locator('[data-contextual-tour-panel="workbench-workspace"]')
    await expect(tour).toContainText('添加项目')
    await expect(
      workbenchPage.locator('[data-tour-add-project] button:visible').first()
    ).toBeVisible()
    await tour.getByRole('button', { name: /下一步|Next/ }).click()
    await expect(tour).toContainText('新建工作区')
    await expect(tour).toContainText('独立的工作目录（worktree）')
    await tour.getByRole('button', { name: /下一步|Next/ }).click()
    await expect(tour).toContainText('恢复在其他AI应用的会话')
    await expect(tour).not.toContainText(/在新(聊天|终端)中恢复/)
    await expect(
      workbenchPage.locator('[data-tour-right-panel] [data-tour-session-history="all"]')
    ).toBeVisible()
    await tour.getByRole('button', { name: /下一步|Next/ }).click()
    await expect(tour).toContainText('创建你的专属 Bot')
    await expect(workbenchPage.locator('[data-tour-create-bot]')).toBeVisible()
    await tour.locator('[data-contextual-tour-skip]').click()
    await expect(tour).toBeHidden()
    await expect
      .poll(() =>
        workbenchPage.evaluate(async () =>
          (await window.api.ui.get()).contextualToursSeenIds?.includes('workbench-workspace')
        )
      )
      .toBe(true)

    await workbenchPage.getByRole('button', { name: '项目墙', exact: true }).click()
    const wall = workbenchPage.locator('[data-screen="wall"]')
    const dialog = workbenchPage.getByRole('dialog', { name: /^(Add a project|添加项目)$/ })
    await expect(dialog).toBeHidden()
    await expect(wall.getByRole('heading', { name: '从一个项目开始' })).toBeVisible()

    const wallGuide = workbenchPage.locator('[data-contextual-tour-panel]')
    const wallHelp = wall.getByRole('button', { name: '项目墙帮助', exact: true })
    await expect(wallGuide.getByText('找到项目', { exact: true })).toBeVisible()
    await wallGuide.locator('[data-contextual-tour-skip]').click()
    await expect(wallGuide).toBeHidden()
    await expect
      .poll(() =>
        workbenchPage.evaluate(async () =>
          (await window.api.ui.get()).contextualToursSeenIds?.includes('workbench-wall')
        )
      )
      .toBe(true)
    await wallHelp.click()
    await expect(wallGuide.getByText('找到项目', { exact: true })).toBeVisible()
    await wallGuide.locator('[data-contextual-tour-skip]').click()

    await wall.locator('.empty-center').getByRole('button', { name: '添加项目' }).click()
    await expect(dialog).toBeVisible()
    await expect(wall.getByText('从一个项目开始', { exact: true })).toBeVisible()
    await workbenchPage.screenshot({ path: testInfo.outputPath('bw-first-run-add-project.png') })

    await workbenchPage.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(wall.getByRole('heading', { name: '从一个项目开始' })).toBeVisible()
    await workbenchPage.screenshot({ path: testInfo.outputPath('bw-first-run-cancel-add.png') })

    // Visit the two formerly auto-probing renderer surfaces after first-run setup.
    const starCopy =
      /Support Orca|Star(?: Orca)? on GitHub|支持 Orca|点击 Orca Star|在 GitHub 上 Star/i
    await workbenchPage.evaluate(() => window.__store!.getState().setActiveView('terminal'))
    await expect(
      workbenchPage.getByText(/Add a project to get started|添加一个项目即可开始/i)
    ).toBeVisible()
    await expect(workbenchPage.getByText(starCopy)).toHaveCount(0)
    await workbenchPage.screenshot({
      path: testInfo.outputPath('bw-empty-workspace-without-star.png')
    })
    await workbenchPage.evaluate(() => {
      const state = window.__store!.getState()
      state.openSettingsPage()
      state.openSettingsTarget({ pane: 'general', repoId: null })
    })
    const general = workbenchPage.locator('[data-settings-section="general"]')
    await expect(general).toBeVisible()
    await expect(general.getByText(starCopy)).toHaveCount(0)
    await workbenchPage.screenshot({
      path: testInfo.outputPath('bw-general-settings-without-star.png')
    })
    await workbenchPage.getByRole('button', { name: '项目墙', exact: true }).click()
    await expect(wall).toBeVisible()

    await expect(dialog).toBeHidden()
    await electronApp.evaluate(({ dialog: nativeDialog, ipcMain }, folderPath) => {
      nativeDialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [folderPath],
        bookmarks: []
      })
      const probe = globalThis as typeof globalThis & { firstProjectCheckoutHandoffDone?: boolean }
      probe.firstProjectCheckoutHandoffDone = false
      ipcMain.removeHandler('telemetry:track')
      ipcMain.handle('telemetry:track', (_event, name) => {
        if (name === 'add_repo_default_checkout_handoff') {
          probe.firstProjectCheckoutHandoffDone = true
        }
      })
    }, seededRepoPath)
    await wall.locator('.empty-center').getByRole('button', { name: '添加项目' }).click()
    await dialog.getByRole('button', { name: /Browse folder|浏览文件夹/ }).click()
    await expect(dialog).toBeHidden()

    // Why: the dialog closes before checkout preparation finishes. Wait for that
    // handoff before clicking the card, so a late auto-activation cannot pass.
    await expect
      .poll(
        () =>
          electronApp.evaluate(
            () =>
              (globalThis as typeof globalThis & { firstProjectCheckoutHandoffDone?: boolean })
                .firstProjectCheckoutHandoffDone
          ),
        { message: 'Wait for the first project checkout handoff', timeout: 30_000 }
      )
      .toBe(true)
    const card = wall.locator('[data-workbench-project-id]')
    const project = card.getByRole('button', { name: path.basename(seededRepoPath), exact: true })
    await expect(project).toBeVisible()
    await expect
      .poll(() => workbenchPage.evaluate(() => window.__store?.getState().activeWorktreeId))
      .toBeNull()
    const addedRepoId = await card.getAttribute('data-workbench-project-id')
    await workbenchPage.screenshot({
      path: testInfo.outputPath('bw-first-run-project-on-wall.png')
    })
    // Auto can launch Claude on first entry. Its theme offer stays over the review button until answered.
    const themeOffer = workbenchPage.locator('[data-sonner-toast]').filter({
      hasText: /Match Claude Code to your Orca theme|让 Claude Code 匹配你的 Orca 主题/
    })
    await workbenchPage.addLocatorHandler(themeOffer, async (offer) => {
      await offer.getByRole('button', { name: /^(No thanks|不用了)$/ }).click()
    })
    await project.click()
    await expect(wall).toBeHidden()
    await expect
      .poll(() =>
        workbenchPage.evaluate((repoId) => {
          const state = window.__store?.getState()
          return Boolean(
            state &&
            repoId &&
            state.worktreesByRepo[repoId]?.some((tree) => tree.id === state.activeWorktreeId)
          )
        }, addedRepoId)
      )
      .toBe(true)

    const total = await workbenchPage.evaluate(async () => {
      // This probe does not cover Codex migration notices.
      window.__store?.getState().markCodexTerminalServerIsolationNoticeSeen()
      window.__store?.getState().markCodexSharedSettingsNoticeSeen()
      const { totalAgentsSpawned } = await window.api.stats.getSummary()
      await window.api.ui.setWithAck({
        starNagBaselineAgents: totalAgentsSpawned,
        starNagNextThreshold: 1,
        starNagCompleted: false,
        starNagDeferredUntil: null
      })
      return totalAgentsSpawned
    })
    await ensureTerminalVisible(workbenchPage)
    const endpoint = await readHookEndpoint(electronApp)
    const pane = await waitForActivePaneHookDescriptor(workbenchPage)
    // Cross a saved threshold through the real stats subscription.
    await emitCodexHookStatus(endpoint, {
      ...pane,
      state: 'working',
      prompt: 'Star threshold probe'
    })
    await expect
      .poll(() =>
        workbenchPage.evaluate(async () => (await window.api.stats.getSummary()).totalAgentsSpawned)
      )
      .toBe(total + 1)

    expect(await workbenchPage.evaluate(() => window.api.gh.viewer())).toEqual({
      login: 'bw-e2e-viewer',
      email: null
    })
    const calls = readFileSync(testInfo.outputPath('isolated-gh', 'calls.txt'), 'utf8')
      .trim()
      .split('\n')
    expect(calls).toContain('viewer')
    expect(calls).not.toContain('orca-star')

    mkdirSync(path.join(seededRepoPath, '.bw'), { recursive: true })
    writeFileSync(
      path.join(seededRepoPath, '.bw/project.toml'),
      'name = "运营看板"\nnorth_star = "让运营数据成为每天行动的依据"\n'
    )
    execFileSync('git', ['add', '.bw/project.toml'], { cwd: seededRepoPath })
    execFileSync('git', ['commit', '-m', 'seed W01 direction'], { cwd: seededRepoPath })
    const formalHead = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: seededRepoPath,
      encoding: 'utf8'
    })
    await runDirectionJourney(workbenchPage, addedRepoId!, {
      observer: {
        async result(name) {
          await workbenchPage.screenshot({ path: testInfo.outputPath(`w01-${name}.png`) })
        }
      }
    })
    const result = readDirectionResult(seededRepoPath)
    expect(result.charter).toContain('让运营每天看清变化，及时安排跟进')
    expect(
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: seededRepoPath, encoding: 'utf8' })
    ).toBe(formalHead)
  })
})
