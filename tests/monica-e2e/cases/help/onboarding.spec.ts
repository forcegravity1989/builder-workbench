import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test as base } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRestart, type RestartShell } from '../../support/restart'
import { handleStatusNotice } from '../../support/status-notice'

const test = base.extend<{ shell: RestartShell }>({
  shell: async ({ browserName }, provideFixture, info) => {
    expect(browserName).toBe('chromium')
    await withRestart(info, provideFixture, 'empty')
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

async function selectTerminalUntil(page: Page, target: RegExp) {
  const modal = page.locator('[data-onboarding-modal]')
  const heading = modal.getByRole('heading', { level: 1 })
  const proceed = modal.locator('footer').getByRole('button', { name: /^(继续|Continue)/i })
  await modal.getByRole('radio', { name: /^(终端|Terminal)(?:\s|$)/i }).click()
  for (let i = 0; i < 8 && !target.test((await heading.innerText()).trim()); i++) {
    const previous = await heading.innerText()
    expect(previous).not.toMatch(/添加项目|Add a project/i)
    await proceed.click()
    await expect(heading).not.toHaveText(previous)
    await expect(heading).toHaveText(/\S/)
  }
  await expect(heading).toHaveText(target)
}

const integrations = '选择终端并继续到连接集成'

const githubOnly = '只登录 GitHub，查看入门清单的连接状态'
const codehubOnly = '退出 GitHub，改为只登录 CodeHub'

async function setConnection(
  shell: RestartShell,
  page: Page,
  provider: 'github' | 'codehub' | 'none' | 'wizard'
) {
  const gh = {
    installed: provider !== 'codehub',
    authenticated: provider === 'github' || provider === 'wizard'
  }
  const codehub = { installed: provider !== 'github', authenticated: provider === 'codehub' }
  await shell.app.evaluate(
    ({ ipcMain }, source) => {
      ipcMain.removeHandler('preflight:check')
      ipcMain.handle('preflight:check', () => ({
        git: { installed: true },
        ...source,
        glab: { installed: false, authenticated: false },
        welink: { installed: true, authenticated: false }
      }))
    },
    { gh, codehub }
  )
  // A forced refresh can join an earlier startup probe. Wait for it to settle first.
  await expect
    .poll(() => page.evaluate(() => window.__store!.getState().preflightStatusLoading), {
      timeout: 30000
    })
    .toBe(false)
  await page.evaluate(() => window.__store!.getState().refreshPreflightStatus({ force: true }))
  await expect
    .poll(() =>
      page.evaluate(() => {
        const status = window.__store!.getState().preflightStatus
        return { gh: status?.gh, codehub: status?.codehub, welink: status?.welink }
      })
    )
    .toMatchObject({ gh, codehub, welink: { installed: true, authenticated: false } })
}

function readSetup(page: Page) {
  return page.evaluate(async () => {
    const { closedAt, outcome, lastCompletedStep, checklist } = await window.api.onboarding.get()
    return { closedAt, outcome, lastCompletedStep, dismissed: checklist.dismissed }
  })
}

test(
  'M009-01 · 已安装两种工具仍显示集成，退出引导并重启后能从帮助重新进入',
  {
    annotation: [
      ...pointNotes('M009', ['skip', 'replay'], {
        M008: {
          'wizard/installed': integrations,
          'checklist/github': githubOnly,
          'checklist/codehub': codehubOnly
        }
      }),
      {
        type: '场景',
        description:
          '首次启动继续到集成页，按 Esc 并确认退出引导。正常退出应用，重新启动，从帮助中的 Monica 入门重新打开初始设置。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '使用隔离的空白配置，不预置项目和已完成的引导记录，两次启动沿用同一配置目录。首次模拟三种工具已安装，仅 GitHub 登录。重启后分别只装并登录 GitHub 或 CodeHub，对照两者都未登录时的入门清单。'
      },
      {
        type: '范围',
        description:
          '核对首装集成展示、退出、重启和手动重开。未登录真实账号、导入、添加项目或走完整引导，未检查各屏操作引导。'
      }
    ]
  },
  async ({ shell }, info) => {
    const page = shell.page
    const modal = page.locator('[data-onboarding-modal]')
    const first = await evidence(page, info)
    let saved: Awaited<ReturnType<typeof readSetup>> | undefined
    try {
      await first.check(
        '首次打开主窗口',
        '自动出现初始设置，还没有完成或跳过记录。',
        modal,
        async () => {
          await expect(modal).toBeVisible({ timeout: 30000 })
          const title = modal.getByRole('heading', { level: 1 })
          await expect(title).toHaveText(/\S/)
          const initial = await readSetup(page)
          expect(initial).toMatchObject({ closedAt: null, outcome: null })
          return `显示「${await title.innerText()}」，关闭时间与结果均为空。`
        }
      )

      await setConnection(shell, page, 'wizard')
      await first.check(
        integrations,
        '两种代码托管工具都已安装时仍显示连接集成。GitHub 和 WeLink 标明可选，GitHub 已连接，CodeHub 和 WeLink 需要登录。',
        modal,
        async () => {
          await selectTerminalUntil(page, /^(连接集成|Connect integrations)$/i)
          const results = []
          for (const name of ['GitHub', 'CodeHub', 'WeLink']) {
            const row = modal.getByRole('heading', { name, exact: true }).locator('..')
            const status =
              name === 'GitHub' ? /^(已连接|Connected)$/i : /^(需要登录|Sign in needed)$/i
            await expect(row.getByText(status)).toBeVisible()
            if (name === 'GitHub' || name === 'WeLink') {
              await expect(row.getByText(/^(（可选）|\(optional\))$/i)).toBeVisible()
            }
            results.push(await row.innerText())
          }
          return results.join('，')
        },
        ['M008/wizard/installed']
      )

      const confirm = page.getByRole('dialog', {
        name: /^(退出引导|Exit onboarding)[？?]$/i
      })
      const leave = confirm.getByRole('button', { name: /^(退出引导|Exit onboarding)$/i })
      await first.check(
        '按 Esc 请求退出',
        '先出现退出确认，说明保留已完成的设置、可从帮助重新打开。',
        confirm,
        async () => {
          await page.keyboard.press('Escape')
          await expect(leave).toBeVisible()
          await expect(confirm).toContainText(/保留已完成的设置|completed settings will be saved/i)
          await expect(confirm).toContainText(
            /帮助菜单重新打开初始设置|reopen setup from the Help menu/i
          )
          return await confirm.innerText()
        }
      )
      await first.check(
        '确认退出引导',
        '引导消失，左下角帮助可用，引导记录为已跳过。',
        page.locator('[data-workbench-rail]'),
        async () => {
          await leave.click()
          await expect(modal).toBeHidden()
          await expect(page.getByRole('button', { name: /^(帮助|Help)$/i })).toBeVisible()
          await expect
            .poll(() => readSetup(page))
            .toMatchObject({
              closedAt: expect.any(Number),
              outcome: 'dismissed',
              dismissed: true
            })
          saved = await readSetup(page)
          expect(saved.closedAt).toBeGreaterThan(0)
          return `引导已关闭，记录为 ${saved.outcome}，关闭时间 ${saved.closedAt}。`
        }
      )
    } finally {
      await first.close()
    }

    if (!saved) {
      throw new Error('未记录首次退出的引导状态')
    }
    const next = await shell.restart()
    await handleStatusNotice(next)
    const reopened = next.locator('[data-onboarding-modal]')
    const botsTip = next.locator('[data-feature-tip="bots"]')
    await next.addLocatorHandler(botsTip, async (tip) => {
      await expect(reopened).toHaveCount(0)
      expect(await readSetup(next)).toEqual(saved)
      await tip.locator('[data-slot="dialog-close"]').click()
      await expect(tip).toBeHidden()
    })
    const after = await evidence(next, info)
    const help = next.getByRole('button', { name: /^(帮助|Help)$/i })
    const setup = next.getByRole('button', { name: /^(初始设置|Initial setup)$/i })
    try {
      await after.check(
        '重新启动应用',
        '帮助入口可见，首次引导未自动弹出，关闭记录完全一致。',
        next.locator('[data-workbench-rail]'),
        async () => {
          await expect(help).toBeVisible()
          await expect(reopened).toHaveCount(0)
          const restored = await readSetup(next)
          expect(restored).toEqual(saved)
          return `引导窗口数为 ${await reopened.count()}，结果 ${restored.outcome}，关闭时间 ${restored.closedAt}。`
        }
      )
      await after.check(
        '从帮助打开入门',
        '入门窗口展示初始设置按钮，点击前仍为已跳过。',
        next.getByRole('dialog').filter({ has: setup }),
        async () => {
          await help.click()
          const item = next.getByRole('menuitem', {
            name: /Monica 入门|Workbench 入门|BW 入门|Getting Started with/i
          })
          await item.click()
          await expect(setup).toBeEnabled()
          await expect(reopened).toHaveCount(0)
          expect(await readSetup(next)).toEqual(saved)
          return `入门窗口显示可用按钮「${await setup.innerText()}」，此前的跳过记录仍在。`
        }
      )
      const guide = next.getByRole('dialog').filter({ has: setup })
      const connect = /连接集成|Connect integrations/i
      const heading = guide.getByRole('heading', { name: connect })
      const done = heading.locator('..').getByText(/^(完成|Done)$/i)
      await after.check(
        githubOnly,
        '连接集成显示「完成」。',
        guide,
        async () => {
          await setConnection(shell, next, 'github')
          await guide.getByRole('button', { name: connect }).click()
          await expect(heading).toBeVisible()
          await expect(done).toBeVisible()
          return '只有 GitHub 已登录，连接集成显示完成。'
        },
        ['M008/checklist/github']
      )
      await after.check(
        codehubOnly,
        '两边都未登录时完成标记消失，仅安装并登录 CodeHub 后恢复。',
        guide,
        async () => {
          await setConnection(shell, next, 'none')
          await expect(heading).toBeVisible()
          await expect(done).toBeHidden()
          await setConnection(shell, next, 'codehub')
          await expect(done).toBeVisible()
          return '两边都退出时没有完成标记，只登录 CodeHub 后再次显示完成。'
        },
        ['M008/checklist/codehub']
      )
      await after.check(
        '点击初始设置',
        '初始设置重新显示，清空关闭时间和跳过记录，进度回到起点。',
        reopened,
        async () => {
          await setup.click()
          await expect(reopened).toBeVisible()
          const title = reopened.getByRole('heading', { level: 1 })
          await expect(title).toHaveText(/How do you want to work with agents|如何.*智能体/i)
          await expect(
            reopened.getByRole('radio', { name: /^(Terminal|终端)(?:\s|$)/i })
          ).toBeVisible()
          const state = await readSetup(next)
          expect(state).toEqual({
            closedAt: null,
            outcome: null,
            lastCompletedStep: -1,
            dismissed: false
          })
          return `重新显示「${await title.innerText()}」，关闭时间和结果均为空，完成步数为零。`
        }
      )
    } finally {
      await after.close()
    }
  }
)

const retry = '打开添加项目，按 Esc 取消'
const team = '不添加项目，继续到团队设置'
const enter = '不选群，点击去工作区'
const prompt = '查看工作区的第一条提示'
const finish = '跳过提示，检查工作区和会话'

test(
  'M007-01 · 首次设置不添加项目也不选群，进入工作区先提示添加项目',
  {
    annotation: [
      ...pointNotes('M007', {
        'projects/retry': retry,
        'workspace/noTeam': [team, enter, finish],
        'guide/empty': prompt
      }),
      { type: '场景', description: '首次设置先取消添加项目，再从团队设置直接进入工作区。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '空白配置，模拟工具已安装、仅 GitHub 登录，没有项目或 WeLink 群。'
      },
      { type: '范围', description: '核对无项目时的提示和空会话。绑定群、添加成功和真实登录另验。' }
    ]
  },
  async ({ shell }, info) => {
    const page = shell.page
    const modal = page.locator('[data-onboarding-modal]')
    const header = modal.getByRole('heading', { level: 1 })
    const footer = modal.locator('footer')
    const add = modal
      .locator('fieldset.bw-launch')
      .getByRole('button', { name: '添加项目', exact: true })
    const picker = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/ })
    const enterWorkspace = footer.getByRole('button', { name: /^(去工作区|Go to workspace)/i })
    const guide = page.locator('[data-contextual-tour-panel="workbench-workspace"]')
    const target = page.locator('[data-tour-add-project] button:visible').first()
    const counts = () =>
      page.evaluate(() => {
        const state = window.__store!.getState()
        return {
          repos: state.repos.length,
          terminals: Object.values(state.tabsByWorktree).flat().length,
          chats: Object.values(state.unifiedTabsByWorktree)
            .flat()
            .filter((tab) => tab.contentType === 'agent-session').length
        }
      })
    const empty = { repos: 0, terminals: 0, chats: 0 }
    const proof = await evidence(page, info)
    try {
      await expect(modal).toBeVisible({ timeout: 30000 })
      await setConnection(shell, page, 'wizard')
      await selectTerminalUntil(page, /^添加项目$/)
      await proof.check(
        retry,
        '回到添加项目这一步，没有登记项目，还可以重新添加。',
        modal,
        async () => {
          await add.click()
          await expect(picker).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(picker).toBeHidden()
          await expect(header).toHaveText('添加项目')
          await expect(add).toBeEnabled()
          expect(await counts()).toEqual(empty)
          return '仍在添加项目页，添加按钮可用，项目数为 0。'
        },
        ['M007/projects/retry']
      )
      await proof.check(
        team,
        '团队设置允许不选群直接进入工作区。',
        modal,
        async () => {
          await footer.getByRole('button', { name: /^(继续|Continue)/i }).click()
          await expect(header).toHaveText('团队设置')
          await expect(enterWorkspace).toBeEnabled()
          expect((await readSetup(page)).closedAt).toBeNull()
          return '团队设置中「去工作区」可用，初始设置尚未完成。'
        },
        ['M007/workspace/noTeam']
      )
      await proof.check(
        enter,
        '初始设置已完成，直接显示工作区，没有打开终端或聊天。',
        guide,
        async () => {
          await enterWorkspace.click()
          await expect(modal).toBeHidden()
          await expect(guide).toBeVisible()
          await expect
            .poll(() => readSetup(page))
            .toMatchObject({ outcome: 'completed', closedAt: expect.any(Number) })
          expect(await page.evaluate(() => window.__store!.getState().activeView)).toBe('terminal')
          expect(await counts()).toEqual(empty)
          return '初始设置记录为已完成。工作区出现引导，项目、终端和聊天均为 0。'
        },
        ['M007/workspace/noTeam']
      )
      await proof.check(
        prompt,
        '第一条提示引导添加第一个项目，侧栏有对应按钮。',
        guide,
        async () => {
          await expect(guide.getByText('添加你的第一个项目', { exact: true })).toBeVisible()
          await expect(target).toBeVisible()
          return '引导显示「添加你的第一个项目」，侧栏添加按钮可见。'
        },
        ['M007/guide/empty']
      )
      await proof.check(
        finish,
        '引导关闭，仍是空工作区。',
        target,
        async () => {
          await guide.locator('[data-contextual-tour-skip]').click()
          await expect(guide).toBeHidden()
          await expect(target).toBeVisible()
          expect(await counts()).toEqual(empty)
          return '没有自动创建项目、终端或聊天。'
        },
        ['M007/workspace/noTeam']
      )
    } finally {
      await proof.close()
    }
  }
)
