import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const first = '完成新手引导，查看左侧应用栏和活动中心入口'
const browse = '从设置进入实验性页面，查看智能体仪表盘'
const find = '搜索智能体仪表盘，点击实验性设置中的结果'
const enable = '打开刚定位到的智能体仪表盘开关'

test.use({ dismissOnboarding: false, seedTestRepo: false })
test(
  'M150-01 · 新档默认显示活动中心，能直接找到智能体仪表盘并搜索开启',
  {
    annotation: [
      ...pointNotes(
        'M150',
        { 'entry/clean': browse, 'entry/search': [find, enable] },
        {
          M151: { 'rail/newProfile': first }
        }
      ),
      { type: '场景', description: '在主窗口第一次寻找会话看板，先浏览，再用设置搜索启用。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '首次启动，无预填配置和已登记项目。按默认选项完成中文引导，不登录。'
      },
      {
        type: '范围',
        description:
          '查新档左栏和活动入口、开关、搜索与主进程设置。未验请求排序、会话分组、弹窗或受限窗口。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await handleStatusNotice(page)
    // Follow W01 from a genuinely absent profile, including host-specific setup screens.
    const intro = page.locator('[data-onboarding-modal]')
    const title = intro.getByRole('heading', { level: 1 })
    const next = intro.locator('footer').getByRole('button', { name: /^(Continue|继续)/ })
    await expect(title).toHaveText(/如何.*智能体/)
    await intro.getByRole('radio', { name: /^终端(?:\s|$)/ }).click()
    await next.click()
    await expect(title).toHaveText('W3 账户')
    await next.click()
    await expect(title).toHaveText('选择默认智能体')
    for (let i = 0; i < 6 && (await title.innerText()) !== '添加项目'; i++) {
      const previous = await title.innerText()
      await next.click()
      await expect(title).not.toHaveText(previous)
    }
    await expect(title).toHaveText('添加项目')
    await next.click()
    await expect(title).toHaveText('团队设置')
    const flags = () =>
      page.evaluate(async () => {
        const settings = await window.api.settings.get()
        return {
          enabled: settings.experimentalAgentDashboardPopout === true,
          used: settings.experimentalAgentDashboardEverEnabled === true
        }
      })
    const sidebar = page.locator('[data-settings-sidebar]')
    const toggle = page.getByRole('switch', { name: /智能体仪表盘|Agent Dashboard/i })
    const experimental = sidebar.getByRole('button', { name: /^(实验性|Experimental)$/i })
    const proof = await evidence(page, info)
    try {
      const rail = page.locator('[data-workbench-rail]')
      await proof.check(
        first,
        '项目墙和活动中心入口都可见，应用栏和活动中心均默认开启。',
        rail,
        async () => {
          await intro.getByRole('button', { name: /^去工作区/ }).click()
          await expect(intro).toBeHidden()
          await expect(rail.getByRole('button', { name: '项目墙', exact: true })).toBeInViewport()
          await expect(page.locator('[data-app-rail-item="activity"]')).toBeInViewport()
          await expect
            .poll(() => page.evaluate(() => window.api.settings.get()))
            .toMatchObject({
              experimentalAppRail: true,
              experimentalActivityCenter: true
            })
          return '左栏项目墙和活动入口可见，主进程读回应用栏和活动中心均开启。'
        },
        ['M151/rail/newProfile']
      )
      expect(await flags()).toEqual({ enabled: false, used: false })
      await proof.check(
        browse,
        '未启用过也能看到可用的开关，初始关闭。',
        toggle,
        async () => {
          await rail.getByRole('button', { name: /^(设置|Settings)$/i }).click()
          await experimental.click()
          await expect(toggle).toBeVisible()
          await toggle.scrollIntoViewIfNeeded()
          await expect(toggle).toBeEnabled()
          await expect(toggle).not.toBeChecked()
          return `开关「${await toggle.getAttribute('aria-label')}」可用，尚未开启。`
        },
        ['M150/entry/clean']
      )
      await proof.check(
        find,
        '从另一个设置页搜索能返回同一个开关，仍处于关闭状态。',
        toggle,
        async () => {
          const term = (await toggle.getAttribute('aria-label'))?.includes('仪表盘')
            ? '智能体仪表盘'
            : 'Agent Dashboard'
          await sidebar.getByRole('button', { name: /^(智能体|Agents)$/i }).click()
          await expect(toggle).toBeHidden()
          await sidebar.getByRole('combobox').fill(term)
          const option = sidebar
            .getByRole('option')
            .filter({ hasText: /实验性|Experimental/i })
            .filter({ hasText: /智能体仪表盘|Agent Dashboard/i })
          await expect(option).toHaveCount(1)
          await option.click()
          await expect(toggle).toBeInViewport()
          await expect(toggle).not.toBeChecked()
          expect(await flags()).toEqual({ enabled: false, used: false })
          return `搜索「${term}」后定位到未开启的仪表盘开关。`
        },
        ['M150/entry/search']
      )
      await proof.check(
        enable,
        '开关变为开启，应用记住本次启用。',
        toggle,
        async () => {
          await toggle.click()
          await expect(toggle).toBeChecked()
          await expect.poll(flags).toEqual({ enabled: true, used: true })
          return '开关已选中，主进程读回当前开启且已有启用记录。'
        },
        ['M150/entry/search']
      )
    } finally {
      await proof.close()
    }
  }
)
