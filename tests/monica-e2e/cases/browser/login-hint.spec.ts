import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

async function prepareBrowser(page: Page, firstVisit: boolean) {
  // The completed onboarding fixture hides both surfaces. Restore their initial
  // conditions before opening the tab so the browser itself starts the tour.
  await ensureTerminalVisible(page)
  await page.waitForFunction(() => window.__store?.getState().persistedUIReady)
  await page.evaluate((firstVisit) => {
    const store = window.__store!
    const state = store.getState()
    if (!state.activeWorktreeId || state.browserTabsByWorktree[state.activeWorktreeId]?.length) {
      throw new Error('需要尚未打开浏览器的本机工作树')
    }
    if (firstVisit) {
      if (
        !state.contextualToursAutoEligible ||
        state.contextualToursSeenIds.includes('browser') ||
        state.featureInteractions.browser ||
        state.activeContextualTourId ||
        state.browserImportHintHidden
      ) {
        throw new Error('首次浏览器引导的配置未就绪')
      }
    } else {
      state.setBrowserImportHintHidden(false)
    }
  }, firstVisit)
  return {
    panel: page.locator('[data-contextual-tour-panel="browser"]'),
    hint: page.locator(
      '[data-browser-overlay-tab-id]:visible [data-contextual-tour-target="browser-import-hint"]'
    ),
    open: async () => {
      await page.locator('button[data-contextual-tour-target="tab-create-menu"]:visible').click()
      await page
        .locator('[data-create-row-item="browser"]:visible')
        .or(page.getByRole('menuitem', { name: /新浏览器选项卡|New Browser Tab/i }))
        .click()
      await expect
        .poll(() =>
          page.evaluate(() => {
            const s = window.__store!.getState()
            const tabs = s.browserTabsByWorktree[s.activeWorktreeId!] ?? []
            return {
              count: tabs.length,
              active: s.activeTabType === 'browser' && s.activeBrowserTabId === tabs[0]?.id,
              hintHidden: s.browserImportHintHidden
            }
          })
        )
        .toEqual({ count: 1, active: true, hintHidden: false })
      await expect(page.locator('[data-browser-overlay-tab-id]:visible')).toBeVisible()
    }
  }
}

const firstVisitTest = test.extend({ firstBrowserVisit: true })
firstVisitTest(
  'M101-01 · 首次浏览器引导说明登录一次即可沿用，也可导入已有登录',
  {
    annotation: [
      ...pointNotes('M101', ['tour']),
      { type: '场景', description: '新建浏览器标签页，从批注引导进入下一步，查看保持登录的说明。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '隔离配置已完成应用初始化，浏览器引导设为未读且允许自动显示。' },
      { type: '范围', description: '只核对浏览器引导，未验证首次安装资格、实际登录、导入或升级。' }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const { panel, open } = await prepareBrowser(page, true)
    const proof = await evidence(page, info)
    try {
      const heading = panel.getByRole('heading')
      const next = panel.getByRole('button', { name: /^(下一步|Next)$/ })
      await proof.check('新建浏览器标签页', '自动显示批注引导，可继续下一步。', panel, async () => {
        await open()
        await expect(heading).toHaveText(/标注设计反馈|Mark design feedback in place/i)
        await expect(next).toBeVisible()
        return await panel.innerText()
      })
      await proof.check(
        '进入保持登录',
        '说明一次登录在当前浏览器配置内重启或更新后仍有效，也可以导入已有登录。',
        panel,
        async () => {
          await next.click()
          await expect(heading).toHaveText(/保持登录|Stay signed in/i)
          const body = panel.locator('p')
          await expect(body).toBeVisible()
          await expect(body).toHaveText(
            /登录一次.*保存在当前浏览器配置文件中.*重启或更新后仍然有效.*也可以.*导入浏览器数据.*Chrome.*Edge.*已有登录|Sign in once.*login is kept in this browser profile.*survives restarts and updates.*also import logins.*Chrome.*Edge/i
          )
          // A toolbar popover can cover a mounted tour. Check the text area in
          // the live window, not just the accessibility tree.
          await expect
            .poll(
              () =>
                body.evaluate((text) => {
                  const box = text.getBoundingClientRect()
                  return [0.25, 0.5, 0.75].every((fraction) => {
                    const top = document.elementFromPoint(
                      box.left + box.width * fraction,
                      box.top + box.height / 2
                    )
                    return text.contains(top)
                  })
                }),
              { message: '保持登录说明不能被菜单遮住' }
            )
            .toBe(true)
          return await panel.innerText()
        }
      )
    } finally {
      await proof.close()
    }
  }
)

test(
  'M101-02 · 从新标签页的导入提示找回登录说明并打开导入界面',
  {
    annotation: [
      ...pointNotes('M101', ['hint']),
      { type: '场景', description: '悬停新标签页的导入按钮读提示，再点击查看导入界面。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '隔离配置已看过浏览器引导，尚未隐藏导入提示。' },
      {
        type: '范围',
        description: '读取悬停按钮的原生标题属性，系统气泡未取证。停在导入界面，未执行导入或登录。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const { hint, open } = await prepareBrowser(page, false)
    const proof = await evidence(page, info)
    try {
      await proof.check('新建浏览器标签页', '新标签页显示导入浏览器数据按钮。', hint, async () => {
        await open()
        await expect(hint).toBeVisible()
        await expect(hint).toHaveAccessibleName(/^(导入浏览器数据|Import browser data)$/i)
        return await hint.innerText()
      })
      await proof.check(
        '悬停导入按钮',
        '说明登录保留范围、重启和更新、从其他浏览器导入登录及设置路径。',
        hint,
        async () => {
          await hint.hover()
          await expect(hint).toHaveAttribute(
            'title',
            /登录状态保存在当前浏览器配置文件中.*重启或更新后仍保持.*导入.*其他浏览器.*已有的登录.*设置.*>.*浏览器|sign-in is kept in this browser profile.*stays after restarts and updates.*import.*logins.*elsewhere.*Settings > Browser/i
          )
          return (await hint.getAttribute('title'))!
        }
      )
      const dialog = page.getByRole('dialog', { name: /从浏览器导入|Import from your browser/i })
      await proof.check('点击导入按钮', '打开浏览器数据导入界面。', dialog, async () => {
        await hint.click()
        const title = dialog.getByRole('heading').first()
        await expect(title).toBeVisible()
        return await title.innerText()
      })
    } finally {
      await proof.close()
    }
  }
)
