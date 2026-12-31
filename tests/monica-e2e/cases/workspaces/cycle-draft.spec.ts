import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectTest as test } from '../../support/project-links'
import { bound, directory, notes, release } from '../../support/version-projects'

const left = '点击顶部侧边栏按钮重新展开版本目录'
const right = ['点击顶部按钮打开右侧栏', '再次点击顶部按钮关闭右侧栏']
const actions = (name: string) => [
  `在${name}页输入未发送的文字`,
  `收折${name}会话栏`,
  `展开${name}会话栏`
]
test(
  'M055-01 · 在计划和验收中收放会话栏，材料铺满后还能接着编辑原草稿',
  notes(
    'M055',
    {
      'controls/left': left,
      'controls/right': right,
      'collapse/plan': actions('计划'),
      'collapse/accept': actions('验收')
    },
    '在同一版本的两个工作区打开不同的原生聊天草稿，核对栏位和会话。',
    '隔离 Git 项目未开始计划和验收，使用 Codex 聊天。Windows 主窗未最大化。',
    '检查侧栏、实际页面尺寸、工作树、聊天标签与输入文字，不发送草稿，不验证系统移窗。'
  ),
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const win = await electronApp.browserWindow(page)
    try {
      expect(await win.evaluate((w) => !w.isMaximized() && !w.isFullScreen())).toBe(true)
    } finally {
      await win.dispose()
    }
    await page.evaluate(() =>
      window.__store!.getState().updateSettingsOrThrow({
        defaultTuiAgent: 'codex',
        agentDefaultSurface: 'chat',
        nativeChatProviders: { codex: true }
      })
    )
    const { section, header, A, repos } = await directory(page, projects)
    const version = 'v7.6'
    const { group } = release(A, version)
    const proof = await evidence(page, info)
    const board = page.locator('.vc-board-slot:visible')
    const toggle = page.getByRole('button', { name: /^(切换侧边栏|Toggle sidebar)$/i })
    const rightButton = page.getByRole('button', { name: /^(切换右侧边栏|Toggle right sidebar)$/i })
    const panel = page.locator('[data-right-sidebar-open]')
    try {
      await proof.check(
        '创建测试版本',
        '计划页打开，两棵工作树分别绑定计划和验收。',
        board,
        async () => {
          await header.hover()
          await section.getByRole('button', { name: '新建版本', exact: true }).click()
          const dialog = page.getByRole('dialog', { name: '新建版本' })
          await dialog.getByPlaceholder('例如 v0.9').fill(version)
          await dialog.getByRole('button', { name: '创建版本', exact: true }).click()
          await expect(dialog).toBeHidden({ timeout: 45000 })
          await expect(page.locator('.g3-version-bound:visible')).toHaveText(version)
          await expect
            .poll(async () => (await bound(page, repos[0], version)).map((t) => t.workflow).sort())
            .toEqual(['acceptance', 'plan'])
          return `版本 ${version} 已打开，计划和验收各一棵树。`
        }
      )
      await proof.check('收起左侧版本栏', '版本目录不再显示，计划材料保留。', board, async () => {
        await toggle.click()
        await expect(section).toBeHidden()
        await expect(board).toBeVisible()
        return '左侧目录已隐藏。'
      })
      await proof.check(
        left,
        '原版本重新可见，当前仍是原计划。',
        section,
        async () => {
          await toggle.click()
          await expect(group).toBeInViewport()
          await expect(page.locator('.g3-version-bound:visible')).toHaveText(version)
          return await group.innerText()
        },
        ['M055/controls/left']
      )
      if (await panel.isVisible()) {
        await rightButton.click()
      }
      await expect(panel).not.toBeInViewport()
      for (const [i, action] of right.entries()) {
        await proof.check(
          action,
          i === 0 ? '右侧栏进入视口，计划保留。' : '右侧栏退出视口，计划保留。',
          i === 0 ? panel : board,
          async () => {
            await rightButton.click()
            await (i === 0 ? expect(panel).toBeInViewport() : expect(panel).not.toBeInViewport())
            await expect(page.locator('.g3-version-bound:visible')).toHaveText(version)
            return `计划仍为 ${version}，右侧栏${i === 0 ? '在视口内' : '不在视口内'}。`
          },
          ['M055/controls/right']
        )
      }
      for (const [label, flow, key] of [
        ['计划', 'plan', 'plan'],
        ['验收', 'acceptance', 'accept']
      ] as const) {
        const [edit, fold, unfold] = actions(label)
        const keys = [`M055/collapse/${key}`]
        const composer = page.locator(
          '[data-native-chat-composer-scope] [contenteditable=true]:visible'
        )
        const current = async () =>
          page.evaluate(() => {
            const s = window.__store!.getState()
            const tree = s.activeWorktreeId!
            return {
              tree,
              tabs: s.unifiedTabsByWorktree[tree]
                .filter((t) => t.contentType === 'agent-session')
                .map((t) => t.id)
            }
          })
        let session: Awaited<ReturnType<typeof current>>
        let draft = '',
          before = 0
        const width = () => board.evaluate((el) => el.getBoundingClientRect().width)
        await proof.check(
          edit,
          '原生聊天输入框含本页专属文字，未发送。',
          composer,
          async () => {
            if (label === '验收') {
              await group.getByRole('button', { name: label, exact: true }).click()
            }
            await page.getByRole('button', { name: `开始${label}`, exact: true }).click()
            await expect(composer).toContainText('SKILL.md', { timeout: 30000 })
            const marker = `待核对${label}材料`
            await composer.press('End')
            await page.keyboard.insertText(marker)
            await expect(composer).toContainText(marker)
            draft = await composer.innerText()
            session = await current()
            expect(session.tree).toBe(
              (await bound(page, repos[0], version)).find((t) => t.workflow === flow)!.id
            )
            expect(session.tabs).toHaveLength(1)
            before = await width()
            return `已输入「${marker}」，材料区宽 ${before} 像素。`
          },
          keys
        )
        await proof.check(
          fold,
          '输入区和分隔条消失，材料占满原来的两栏。',
          board,
          async () => {
            await board.getByRole('button', { name: '收折会话栏' }).click()
            await expect(composer).toBeHidden()
            await expect(page.locator('.vc-split:visible')).toHaveCount(0)
            await expect.poll(width).toBeGreaterThan(before + 100)
            await expect
              .poll(() =>
                board.evaluate((el) =>
                  Math.abs(el.parentElement!.clientWidth - el.getBoundingClientRect().width)
                )
              )
              .toBeLessThanOrEqual(2)
            return `材料区已扩展到 ${await width()} 像素。`
          },
          keys
        )
        await proof.check(
          unfold,
          '原工作树与聊天标签未换，草稿全文保留，材料恢复原宽。',
          composer,
          async () => {
            await board.getByRole('button', { name: '展开会话栏' }).click()
            await expect(composer).toBeEditable()
            await expect.poll(() => composer.innerText()).toBe(draft)
            expect(await current()).toEqual(session)
            await expect.poll(async () => Math.abs((await width()) - before)).toBeLessThanOrEqual(2)
            return `原聊天草稿 ${draft.length} 个字符逐字一致，材料宽 ${await width()} 像素。`
          },
          keys
        )
      }
    } finally {
      await proof.close()
    }
  }
)
