import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { clickFileInExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { browserGroup, tabMenu } from '../../support/close-right'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

test(
  'M233-01 · 关闭手册右侧的两页附录，保留待发批注和另一窗格',
  {
    annotation: [
      ...pointNotes('M233', {
        'right/browser': [
          '右键手册选择关闭右侧标签',
          '取消关闭',
          '再次选择关闭右侧标签',
          '确认关闭'
        ],
        'right/protected': '再次右键手册'
      }),
      {
        type: '场景',
        description: '从手册标签右键整理网页，先取消再确认。右边只剩有待发批注的网页时，命令变灰。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '主窗格依次有终端、手册、两页附录和带批注的网页，下方另有一页。'
      },
      {
        type: '范围',
        description: '核对浏览器菜单和本地批注。未验固定标签、机器人主页和跨机并发修改。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const menu = await tabMenu(page)
    const { anchor, first, second, draft, other, read } = await browserGroup(
      page,
      menu.tree,
      menu.terminal.groupId
    )
    const proof = await evidence(page, info)
    const names = new Map([
      [menu.terminal.entityId, '终端'],
      [anchor, '工作手册'],
      [first, '附录一'],
      [second, '附录二'],
      [draft, '待发批注']
    ])
    const checkTabs = async (middle: string[]) => {
      const source = [menu.terminal.entityId, anchor, ...middle, draft]
      const browsers = [anchor, ...middle, draft, other].sort()
      await expect.poll(read).toEqual({
        source,
        other: [[other]],
        browsers,
        notes: ['请保留这条批注']
      })
      for (const id of [...source, other]) {
        await expect(menu.tab(id)).toBeVisible()
      }
      const state = await read()
      return `主窗格从左到右为${state.source.map((id) => names.get(id!)).join('、')}。另一窗格保留原网页，批注「${state.notes?.[0]}」。`
    }
    try {
      await proof.check(
        '核对手册和附录的顺序',
        '手册左边是终端，右侧有三页。',
        menu.strip,
        async () => {
          await menu.tab(anchor).click()
          await expect(menu.tab(anchor)).toHaveAttribute('data-active', 'true')
          return checkTabs([first, second])
        }
      )
      await proof.check(
        '右键手册选择关闭右侧标签',
        '弹出右侧关闭确认。',
        menu.dialog,
        () => menu.request(anchor),
        ['M233/right/browser']
      )
      await proof.check(
        '取消关闭',
        '两页附录及其他标签全部保留。',
        menu.strip,
        async () => {
          await menu.cancel()
          return checkTabs([first, second])
        },
        ['M233/right/browser']
      )
      await proof.check(
        '再次选择关闭右侧标签',
        '再次询问是否关闭右侧标签。',
        menu.dialog,
        () => menu.request(anchor),
        ['M233/right/browser']
      )
      await proof.check(
        '确认关闭',
        '两页附录消失，终端、手册、待发批注及另一窗格的网页保留。',
        menu.strip,
        async () => {
          await menu.dialog.getByRole('button', { name: /^(关闭标签页|Close tabs)$/i }).click()
          await expect(menu.dialog).toBeHidden()
          await expect(menu.tab(first)).toHaveCount(0)
          await expect(menu.tab(second)).toHaveCount(0)
          return checkTabs([])
        },
        ['M233/right/browser']
      )
      await proof.check(
        '再次右键手册',
        '同窗格右侧只剩带批注网页，关闭右侧标签置灰。',
        menu.item,
        async () => {
          await menu.tab(anchor).click({ button: 'right' })
          await expect(menu.item).toBeVisible()
          await expect(menu.item).toBeDisabled()
          return `「${await menu.item.innerText()}」已禁用。${await checkTabs([])}`
        },
        ['M233/right/protected']
      )
    } finally {
      await proof.close()
    }
  }
)

test(
  'M233-02 · 从终端、编辑器或聊天取消关闭右侧标签，四个标签都保留',
  {
    annotation: [
      ...pointNotes('M233', {
        'right/terminal': ['右键终端并选择关闭右侧标签', '取消从终端发起的关闭'],
        'right/editor': ['右键编辑器并选择关闭右侧标签', '取消从编辑器发起的关闭'],
        'right/chat': ['右键聊天并选择关闭右侧标签', '取消从聊天发起的关闭'],
        'right/empty': '右键最右侧的网页标签'
      }),
      { type: '场景', description: '逐一右键终端、文档和聊天标签，每次选择关闭右侧标签后取消。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '临时仓库含 README.md，同组最右侧有一个普通网页。' },
      {
        type: '范围',
        description:
          '验证三个入口的确认和取消，以及最右侧网页的菜单置灰。聊天使用空会话标签，未连接模型。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const menu = await tabMenu(page)
    expect(await clickFileInExplorer(page, ['README.md'])).toBe('README.md')
    await expect(page.locator('.editor-header-path:visible')).toContainText('README.md')
    const { editor, chat } = await page.evaluate(
      async ({ tree, groupId }) => {
        const state = window.__store!.getState()
        const editor = state.groupsByWorktree[tree].find((g) => g.id === groupId)?.activeTabId
        if (!editor) {
          throw new Error('未选中文档')
        }

        // Match Orca's multi-window fixture. A renderer-only tab is lost on the next layout frame.
        const chat = crypto.randomUUID()
        const reply = await window.api.runtime.call({
          method: 'layout.apply',
          params: {
            command: {
              type: 'openAgentSessionTab',
              workspace: tree,
              sessionId: crypto.randomUUID(),
              tabId: chat,
              agent: 'claude',
              groupId,
              afterTabId: editor
            }
          }
        })
        const result = reply && typeof reply === 'object' && 'result' in reply ? reply.result : null
        if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
          throw new Error('工作区未接受聊天标签')
        }
        return { editor, chat }
      },
      { tree: menu.tree, groupId: menu.terminal.groupId }
    )
    await expect(menu.tab(chat)).toBeVisible()
    const web = await page.evaluate(
      ({ tree, groupId }) =>
        window.__store!.getState().createBrowserTab(tree, 'about:blank', { targetGroupId: groupId })
          .id,
      { tree: menu.tree, groupId: menu.terminal.groupId }
    )
    const proof = await evidence(page, info)
    const entries = [
      ['终端', menu.terminal.entityId],
      ['编辑器', editor],
      ['聊天', chat]
    ] as const
    async function verifyOrder() {
      const tabs = menu.strip.locator('[data-tab-id]')
      await expect(tabs).toHaveCount(4)
      const order = await tabs.evaluateAll((rows) =>
        rows.map((tab) => tab.getAttribute('data-tab-id'))
      )
      expect(order).toEqual([...entries.map(([, id]) => id), web])
      return `标签栏从左到右为终端、README.md、聊天、网页，共 ${order.length} 项。`
    }
    try {
      await proof.check('核对同组标签', '网页位于三个入口右侧。', menu.strip, verifyOrder)
      for (const [name, id] of entries) {
        const ids = [
          `M233/right/${({ 终端: 'terminal', 编辑器: 'editor', 聊天: 'chat' } as const)[name]}`
        ]
        await proof.check(
          `右键${name}并选择关闭右侧标签`,
          '显示右侧关闭确认。',
          menu.dialog,
          () => menu.request(id),
          ids
        )
        await proof.check(
          `取消从${name}发起的关闭`,
          '四个标签都保留。',
          menu.strip,
          async () => {
            await menu.cancel()
            for (const key of [menu.terminal.entityId, editor, chat, web]) {
              await expect(menu.tab(key)).toBeVisible()
            }
            return verifyOrder()
          },
          ids
        )
      }
      await proof.check(
        '右键最右侧的网页标签',
        '网页右侧没有其他标签，「关闭右侧标签」可见且置灰。',
        menu.item,
        async () => {
          const order = await verifyOrder()
          await menu.tab(web).click({ button: 'right' })
          await expect(menu.item).toBeVisible()
          await expect(menu.item).toBeDisabled()
          return `${order}网页菜单中的「${await menu.item.innerText()}」已禁用。`
        },
        ['M233/right/empty']
      )
    } finally {
      await proof.close()
    }
  }
)
