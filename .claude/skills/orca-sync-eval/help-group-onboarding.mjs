import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { requireFixture } from './support.mjs'
import {
  helpItem,
  runHelp,
  samePath,
  showWall,
  skipOnboarding,
  until
} from './help-group-shell.mjs'

export const onboardingCase = (selected) => (ctx) =>
  runHelp(
    ctx,
    selected,
    async ({ page: firstPage, launch, out, shot, record, setStep, config }) => {
      let page = firstPage
      setStep('初次启用')
      if (selected === 'M003') {
        const workspaceDir = await page.evaluate(
          async () => (await window.api.settings.get()).workspaceDir
        )
        const { workspaceDir: expectedWorkspace, projectsDir } = config.M003 ?? {}
        requireFixture(
          typeof expectedWorkspace === 'string' && path.win32.isAbsolute(expectedWorkspace),
          '请配置本机预期默认工作区路径 M003.workspaceDir'
        )
        requireFixture(
          typeof projectsDir === 'string' && path.win32.isAbsolute(projectsDir),
          '请配置本机预期默认项目父目录 M003.projectsDir'
        )
        assert.ok(samePath(workspaceDir, expectedWorkspace), workspaceDir)
        record('首次开发壳的工作区默认目录', workspaceDir)
      }
      const initial = await page.evaluate(() => window.api.onboarding.get())
      record('新配置的入门状态', initial)
      if (selected !== 'M012') {
        requireFixture(initial.closedAt === null, '需要从未完成首次引导的专用配置')
      }
      if (!initial.closedAt && selected !== 'M007') {
        await shot(page.locator('[data-onboarding-modal]'), '01-first-onboarding')
        record('首次跳过保存', await skipOnboarding(page, true))
      }
      if (selected === 'M003') {
        setStep('原生窗口显示默认新建项目目录')
        const wall = await showWall(page)
        await wall
          .locator('.empty-center')
          .getByRole('button', { name: '添加项目', exact: true })
          .click()
        const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/ })
        await add.getByRole('button', { name: /创建新项目|新建项目|Create new project/i }).click()
        const create = page.getByRole('dialog', { name: /^(创建新项目|Create a new project)$/i })
        await create.locator('#create-project-name').fill('help-default-path-preview')
        const expected = path.join(config.M003.projectsDir, 'help-default-path-preview')
        const preview = await until(async () => {
          const p = await create.locator('p[title]').getAttribute('title')
          return p && samePath(p, expected) && p
        })
        record('原生新建项目预览默认 projects 目录', preview)
        await shot(create, '04-default-project-path-preview')
        await page.keyboard.press('Escape')
        await create.waitFor({ state: 'hidden' })
        if (await add.isVisible()) {
          await page.keyboard.press('Escape')
        }
        await add.waitFor({ state: 'hidden' })
      }
      if (selected === 'M012') {
        setStep('帮助中的问 Monica 入口')
        await page.getByRole('button', { name: /^(帮助|Help)$/ }).click()
        const item = page.getByRole('menuitem', { name: /问 Monica|Ask Monica/i })
        await item.waitFor()
        const help = item.locator('xpath=..')
        await shot(help, '02-help-menu')
        const enabled = await item.isEnabled()
        record('帮助菜单显示问 Monica', {
          label: await item.innerText(),
          enabled,
          menu: await help.innerText()
        })
        if (!enabled) {
          return '部分验证：帮助入口可见，隔离桌面中入口禁用，无法询问和验证 Cursor 答复'
        }
        const readFrontTab = () =>
          page.evaluate(() => {
            const state = window.__store.getState()
            const workspace = state.activeWorkspaceKey ?? state.activeWorktreeId
            const groupId = state.activeGroupIdByWorktree[workspace]
            const group = state.groupsByWorktree[workspace]?.find(({ id }) => id === groupId)
            const tab = state.unifiedTabsByWorktree[workspace]?.find(
              ({ id }) => id === group?.activeTabId
            )
            return {
              view: state.activeView,
              workspace,
              tabId: tab?.id ?? null,
              type: tab?.contentType ?? null,
              sessionId: tab?.entityId ?? null
            }
          })
        const before = await readFrontTab()
        record('点击前的活动会话', before)
        await item.click()
        const home = await until(async () => {
          const front = await readFrontTab()
          if (
            front.view !== 'terminal' ||
            !front.workspace?.startsWith('folder:') ||
            front.type !== 'agent-session' ||
            !front.sessionId ||
            (front.workspace === before.workspace && front.tabId === before.tabId)
          ) {
            return false
          }
          const bot = await page.evaluate(async () => {
            const reply = await window.api.runtime.call({ method: 'bots.list' })
            if (!reply.ok) {
              return null
            }
            const support = reply.result.bots.find(
              ({ templateId }) => templateId === 'workbench-monica-support'
            )
            return support
              ? {
                  folderWorkspaceId: support.folderWorkspaceId,
                  chatSessionId: support.chatSessionId,
                  agent: support.agent
                }
              : null
          })
          return bot &&
            front.workspace === `folder:${bot.folderWorkspaceId}` &&
            front.sessionId === bot.chatSessionId
            ? { ...front, agent: bot.agent }
            : false
        }, 45000)
        record('问 Monica 打开的主页会话', home)
        await shot(page.locator('body'), '03-monica-home')
        return '部分验证：已核对问 Monica 打开的主页会话，尚未验证实际 Cursor 排查答复'
      }
      const createProject = async (add, name, target) => {
        setStep('重试并创建隔离 Git 项目')
        await add.getByRole('button', { name: /创建新项目|新建项目|Create new project/i }).click()
        const create = page.getByRole('dialog', { name: /^(创建新项目|Create a new project)$/i })
        await create.locator('#create-project-name').fill(name)
        const pathPreview = await create.locator('p[title]').getAttribute('title')
        assert.ok(pathPreview && samePath(pathPreview, target), '创建路径不是隔离夹具目录')
        assert.ok(!existsSync(target))
        await create.getByRole('button', { name: /^(创建项目|Create project)$/i }).click()
        await create.waitFor({ state: 'hidden', timeout: 25000 })
        assert.equal(
          execFileSync('git', ['-C', target, 'rev-parse', '--is-inside-work-tree'], {
            encoding: 'utf8'
          }).trim(),
          'true'
        )
      }
      const enterFromSetup = async () => {
        const modal = page.locator('[data-onboarding-modal]')
        const title = modal.getByRole('heading', { level: 1 })
        const next = modal.locator('footer').getByRole('button', { name: /^继续/ })
        setStep('从首次设置继续到添加项目')
        await modal.getByRole('radio', { name: /^终端(?:\s|$)/ }).click()
        const advance = async () => {
          const before = await title.innerText()
          await next.click()
          return until(async () => {
            const after = (await title.innerText()).trim()
            return after && after !== before && after
          })
        }
        assert.equal(await advance(), 'W3 账户')
        assert.equal(await advance(), '选择默认智能体')
        const steps = []
        for (let i = 0; i < 6; i++) {
          const step = await advance()
          steps.push(step)
          if (step === '连接集成') {
            setStep('检查首次集成的代码托管和可选 WeLink，直接继续')
            const tools = await until(
              () =>
                page.evaluate(() => {
                  const state = window.__store.getState()
                  if (
                    !state.preflightStatusChecked ||
                    state.preflightStatusLoading ||
                    state.preflightStatusError
                  ) {
                    return false
                  }
                  const status = state.preflightStatus
                  if (!status?.gh || !status.codehub || !status.welink) {
                    return false
                  }
                  const label = (tool) =>
                    !tool.installed ? 'CLI 未安装' : tool.authenticated ? '已连接' : '需要登录'
                  return {
                    GitHub: label(status.gh),
                    CodeHub: label(status.codehub),
                    WeLink: label(status.welink)
                  }
                }),
              30000
            )
            for (const [name, expected] of Object.entries(tools)) {
              const heading = modal.getByRole('heading', { name, exact: true })
              await heading.waitFor({ state: 'visible' })
              const row = heading.locator('..')
              await row.getByText(expected, { exact: true }).waitFor({ state: 'visible' })
              if (name === 'WeLink') {
                assert.ok(await row.getByText('（可选）', { exact: true }).isVisible())
              }
            }
            record('初始设置的三项状态与当前检查一致，WeLink 标为可选', tools)
            await shot(modal, 'first-launch-integrations')
            setStep('不操作集成，继续到添加项目')
          }
          if (step === '添加项目') {
            break
          }
        }
        record('初始设置实际经过的步骤', steps)
        assert.ok(steps.includes('连接集成'), '首次引导没有经过连接集成')
        assert.equal(steps.at(-1), '添加项目')
        const parent = path.join(out, 'fixtures')
        mkdirSync(parent)
        await page.evaluate(
          (dir) => window.__store.getState().updateSettings({ workspaceDir: dir }),
          parent
        )
        await until(async () =>
          samePath(
            await page.evaluate(() => window.api.repos.getDefaultCreateProjectParent()),
            parent
          )
        )
        const name = 'help-project-fixture'
        const target = path.join(parent, name)
        const projects = modal.locator('fieldset.bw-launch')
        const start = projects.getByRole('button', { name: '添加项目', exact: true })
        const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/ })
        setStep('在向导中取消添加，再次打开添加项目')
        await start.click()
        await add.waitFor()
        await shot(add, '02-wizard-add')
        await page.keyboard.press('Escape')
        await add.waitFor({ state: 'hidden' })
        await start.waitFor()
        assert.equal(await title.innerText(), '添加项目')
        assert.equal(await page.evaluate(() => window.__store.getState().repos.length), 0)
        await shot(modal, '03-cancelled')
        await start.click()
        await add.waitFor()
        await createProject(add, name, target)
        const row = projects.locator('.item').filter({ has: page.getByText(name, { exact: true }) })
        const shown = row.locator('p[title]')
        await shown.waitFor()
        assert.ok(samePath(await shown.innerText(), target))
        assert.ok(await start.isEnabled())
        record('向导中已添加的项目', { name, path: await shown.innerText(), canAdd: true })
        await shot(modal, '04-wizard-project')
        setStep('未选群，直接从团队设置进入工作区')
        assert.equal(await advance(), '团队设置')
        await modal.getByText(/WeLink PL 群/).waitFor()
        const sessions = () =>
          page.evaluate(() => {
            const s = window.__store.getState()
            return {
              terminals: Object.values(s.tabsByWorktree).flat().length,
              chats: Object.values(s.unifiedTabsByWorktree)
                .flat()
                .filter((tab) => tab.contentType === 'agent-session').length
            }
          })
        const empty = { terminals: 0, chats: 0 }
        assert.deepEqual(await sessions(), empty)
        await shot(modal, '05-team-no-selection')
        await modal
          .locator('footer')
          .getByRole('button', { name: /^去工作区/ })
          .click()
        await modal.waitFor({ state: 'hidden' })
        const guide = page.locator('[data-contextual-tour-panel="workbench-workspace"]')
        await guide.getByText('从这里开始工作', { exact: true }).waitFor()
        await page.locator('[data-tour-create-workspace]:visible').first().waitFor()
        const saved = await until(async () => {
          const setup = await page.evaluate(() => window.api.onboarding.get())
          return setup.closedAt && setup
        })
        assert.equal(saved.outcome, 'completed')
        assert.equal(await page.evaluate(() => window.__store.getState().activeView), 'terminal')
        await shot(page.locator('body'), '06-workspace-guide')
        await guide.locator('[data-contextual-tour-skip]').click()
        await guide.waitFor({ state: 'hidden' })
        const after = await sessions()
        record('未选群完成首次设置，工作区引导关闭后没有自动打开终端或聊天', {
          outcome: saved.outcome,
          ...after
        })
        assert.deepEqual(after, empty)
        const wall = await showWall(page)
        const open = wall.getByRole('button', { name, exact: true })
        await open.waitFor()
        const wallGuide = page.locator('[data-contextual-tour-panel="workbench-wall"]')
        await wallGuide.locator('[data-contextual-tour-skip]').click()
        await wallGuide.waitFor({ state: 'hidden' })
        await shot(wall, '07-added-project-card')
        return { open, target, wall }
      }
      const prepareProject = async () => {
        const parent = path.join(out, 'fixtures')
        const name = 'help-project-fixture'
        const target = path.join(parent, name)
        mkdirSync(parent)
        setStep('用隔离配置选择新项目的默认父目录')
        await page.getByRole('button', { name: /^(设置|Settings)$/ }).click()
        let directory = page.getByRole('textbox', { name: /^(工作区目录|Workspace directory)$/i })
        if (!(await directory.isVisible())) {
          await page.evaluate(() =>
            window.__store.getState().openSettingsTarget({
              pane: 'general',
              sectionId: 'general-workspace-folder',
              repoId: null
            })
          )
          directory = page.getByRole('textbox', { name: /^(工作区目录|Workspace directory)$/i })
        }
        await directory.fill(parent)
        await directory.press('Enter')
        await until(async () => {
          const saved = await page.evaluate(
            async () => (await window.api.settings.get()).workspaceDir
          )
          return saved && samePath(saved, parent)
        })
        await page.evaluate(() => window.__store.getState().closeSettingsPage())
        setStep('项目墙空状态打开原生添加窗口')
        const wall = await showWall(page)
        const empty = wall
          .locator('.empty-center')
          .getByRole('button', { name: '添加项目', exact: true })
        const activeModal = () => page.evaluate(() => window.__store.getState().activeModal)
        const add = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/ })
        await empty.click()
        await add.waitFor()
        assert.equal(await activeModal(), 'add-repo')
        assert.ok(await wall.isVisible())
        await shot(page.locator('body'), '05-native-add-over-wall')
        record('原生添加窗口与项目墙', {
          activeModal: await activeModal(),
          heading: await add.getByRole('heading').innerText()
        })
        setStep('取消添加，空页面仍可重试')
        await page.keyboard.press('Escape')
        await add.waitFor({ state: 'hidden' })
        await empty.waitFor()
        assert.equal(await activeModal(), 'none')
        assert.equal(await wall.locator('article').count(), 0)
        await shot(wall, '06-empty-after-cancel')
        await empty.click()
        await add.waitFor()
        assert.equal(await activeModal(), 'add-repo')
        record('取消后空页面仍能重试', {
          emptyButtonRestored: true,
          reopenedModal: await activeModal()
        })
        await createProject(add, name, target)
        const open = wall.getByRole('button', { name, exact: true })
        await open.waitFor({ timeout: 20000 })
        await shot(wall, '07-added-project-card')
        record('项目创建并显示新卡', { repo: target, git: true, card: await open.innerText() })
        return { open, target, wall }
      }
      if (selected === 'M003') {
        await prepareProject()
        return '覆盖当前主机的开发壳路径。安装包与其他磁盘布局需分别准备实例验证。'
      }
      if (selected === 'M007') {
        const { open, target, wall } = await enterFromSetup()
        setStep('由项目卡进入真实项目')
        await open.click()
        await wall.waitFor({ state: 'hidden' })
        const focus = await until(
          () =>
            page.evaluate((expected) => {
              const s = window.__store.getState()
              const repo = s.repos.find(
                (item) => item.path.replaceAll('/', '\\').toLowerCase() === expected.toLowerCase()
              )
              if (!repo) {
                return false
              }
              const worktree = s.activeWorktreeId
              const active = s.activeRepoId === repo.id || worktree?.startsWith(`${repo.id}::`)
              return s.activeView === 'terminal' && active
                ? { id: repo.id, worktree, view: s.activeView, path: repo.path }
                : false
            }, target),
          12000
        )
        await shot(page.locator('body'), '08-entered-project')
        record('新卡进入已选项目', focus)
        return '已核对首次添加、未选群进入工作区与新卡。连续添加、群授权、选群拦截、取消选择和绑定后进入仍待验证。空项目墙取消重试由 M003 单独检查。'
      }

      setStep('跳过后重启原配置')
      const { closedAt } = await page.evaluate(() => window.api.onboarding.get())
      assert.ok(closedAt)
      page = await launch()
      const postRestart = await page.evaluate(() => window.api.onboarding.get())
      assert.equal(postRestart.closedAt, closedAt)
      assert.equal(await page.locator('[data-onboarding-modal]').count(), 0)
      record('重启后不自动重播', postRestart)
      const restartDialogs = page.getByRole('dialog').filter({ visible: true })
      const dialogs = await restartDialogs.allTextContents()
      record('重启后的其它窗口', dialogs)
      await shot(page.locator('body'), '01b-restarted')
      for (const dialog of await restartDialogs.all()) {
        if (!(await dialog.isVisible())) {
          continue
        }
        const text = await dialog.innerText()
        assert.ok(
          !/首次引导|Initial Setup|Welcome to Workbench|欢迎使用/.test(text),
          '重启后显示了预期外的首次引导窗口'
        )
        const dismiss = dialog
          .getByRole('button', {
            name: /^(以后再说|暂不|稍后|取消|关闭|跳过|OK|好|确定|Dismiss|Cancel|Close|Later|Skip)$/i
          })
          .first()
        await ((await dismiss.isVisible()) ? dismiss.click() : page.keyboard.press('Escape'))
        await dialog.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
      }
      setStep('从帮助进入入门并主动重播首次引导')
      await helpItem(page, /Monica 入门|Workbench 入门|Getting Started with/i)
      const setup = page.getByRole('button', { name: /^(初始设置|Initial setup)$/i })
      await setup.waitFor()
      await shot(page.locator('body'), '02-help-setup')
      await setup.click()
      const onboarding = page.locator('[data-onboarding-modal]')
      await onboarding.waitFor()
      const replay = await onboarding.evaluate((node) => ({
        title:
          node.querySelector('h1, h2, h3, [role=heading]')?.textContent?.trim() ||
          node.getAttribute('aria-label'),
        visible: node.getClientRects().length > 0
      }))
      const replayState = await page.evaluate(() => window.api.onboarding.get())
      record('既有配置从帮助重播', { ...replay, state: replayState })
      assert.ok(replay.visible && replay.title)
      assert.equal(replayState.closedAt, null)
      assert.equal(replayState.outcome, null)
      assert.equal(replayState.lastCompletedStep, -1)
      assert.equal(replayState.checklist.dismissed, false)
      await shot(page.locator('body'), '03-help-reopened-onboarding').catch((error) =>
        record('重播截图', error.message)
      )
      if (await onboarding.isVisible()) {
        await skipOnboarding(page, true)
      }
      if (await setup.isVisible()) {
        await page.keyboard.press('Escape')
      }
      const { wall, open } = await prepareProject()
      const alt = path.join(out, 'second-filter-fixture')
      mkdirSync(alt)
      execFileSync('git', ['-C', alt, 'init', '-b', 'main'])
      await page.evaluate((repo) => window.__store.getState().addRepoPath(repo), alt)
      await wall.getByRole('button', { name: 'second-filter-fixture', exact: true }).waitFor()
      setStep('项目墙引导与筛选的 Esc 顺序')
      const overlay = page.locator('[data-contextual-tour-panel="workbench-wall"]')
      if (!(await overlay.isVisible())) {
        await wall.getByRole('button', { name: '项目墙帮助' }).click()
      }
      await overlay.waitFor()
      await shot(page.locator('body'), '06-wall-tour')
      const workspaceFilter = page
        .getByRole('button', { name: /^(工作区选项|Workspace options)/i })
        .filter({ visible: true })
        .first()
      let tour = overlay
      if (!(await workspaceFilter.isVisible())) {
        await page.keyboard.press('Escape')
        await open.click()
        await wall.waitFor({ state: 'hidden' })
        const sourceControl = page
          .getByRole('button', { name: /^(源代码控制|Source Control)(\s|$)/ })
          .first()
        await sourceControl.click()
        await page.getByRole('button', { name: '源代码管理帮助', exact: true }).click()
        tour = page.locator('[data-contextual-tour-panel="workbench-source-control"]')
        await tour.waitFor()
      }
      const buttons = await page.evaluate(() =>
        [...document.querySelectorAll('button[aria-label]')]
          .filter(
            (button) =>
              button.getClientRects().length &&
              /筛选|过滤|项目|filter|project/i.test(button.getAttribute('aria-label'))
          )
          .map((button) => button.getAttribute('aria-label'))
      )
      record('可见筛选入口', buttons)
      await workspaceFilter.click()
      const options = page.getByRole('menu').filter({ visible: true }).first()
      const projectOption = options
        .getByRole('menuitem', { name: /^(项目|Projects)(\s|$)/i })
        .first()
      await projectOption.hover()
      const menu = page
        .getByRole('menu')
        .filter({ visible: true })
        .filter({ hasText: 'second-filter-fixture' })
      await menu.waitFor()
      assert.ok(await tour.isVisible())
      record('Esc 前引导与项目筛选均打开', {
        guide: await tour.getAttribute('aria-label'),
        menu: await menu.innerText()
      })
      await shot(page.locator('body'), '07-guide-and-project-filter').catch((error) =>
        record('两层截图', error.message)
      )
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      const firstEscape = {
        guide: await tour.isVisible(),
        projectFilter: await menu.isVisible(),
        workspaceOptions: await options.isVisible()
      }
      record('第一次 Esc', firstEscape)
      assert.ok(firstEscape.guide && !firstEscape.projectFilter)
      await shot(page.locator('body'), '08-filter-dismissed-guide-remains').catch((error) =>
        record('第一次 Esc 截图', error.message)
      )
      await page.keyboard.press('Escape')
      await tour.waitFor({ state: 'hidden' })
      const secondEscape = { guide: await tour.isVisible(), projectFilter: await menu.isVisible() }
      record('第二次 Esc', secondEscape)
      assert.deepEqual(secondEscape, { guide: false, projectFilter: false })
      return '通过'
    }
  )
