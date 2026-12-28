import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { setupChatFile } from '../../support/chat-files'
import { pointNotes } from '../../support/point-notes'

for (const [id, format, mode] of [
  ['01', 'HTML', '当前窗格'],
  ['02', 'Markdown', '当前窗格'],
  ['03', 'HTML', '分屏'],
  ['04', 'Markdown', '分屏'],
  ['05', 'HTML', '默认'],
  ['06', 'Markdown', '默认'],
  ['07', 'HTML', '已有邻窗'],
  ['08', 'Markdown', '已有邻窗']
]) {
  const html = format === 'HTML'
  const neighbor = mode === '已有邻窗'
  const split = mode === '分屏' || neighbor
  const initial = mode === '默认'
  const formatKey = html ? 'browser' : 'editor'
  const kind = `html/${formatKey}`
  const placement = neighbor
    ? 'split/neighbor'
    : initial
      ? html
        ? 'current/initialHtml'
        : 'current/initialMarkdown'
      : (split ? 'split/' : 'current/') + formatKey
  const location = neighbor ? '聊天右侧已有窗格' : split ? '聊天右侧新窗格' : '聊天原窗格'
  const target = html ? '内置浏览器' : '编辑器'
  test(
    `M097-${id} · 从聊天${initial ? '按默认设置' : ''}打开 ${format}，在${location}查看正文`,
    {
      annotation: [
        ...pointNotes('M097', {
          [kind]: ['点击文件链接', '选择首项打开文件'],
          [placement]: neighbor
            ? ['查看聊天回复', '确认右侧空窗格', '选择首项打开文件']
            : split
              ? ['查看聊天回复', '选择首项打开文件']
              : ['查看聊天回复', '选择首项打开文件', '切回原聊天']
        }),
        {
          type: '场景',
          description: `点击原生聊天回复里的 ${format} 链接，选择首项，在${location}用${target}查看正式稿。`
        },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: `隔离会话加载本地记录，展示位置为${split ? '分屏' : mode}，${neighbor ? '打开前先准备空白右窗格' : '单窗格起步'}。临时目录和子目录有同名的旧稿和正式稿。`
        },
        {
          type: '范围',
          description: '只测本地聊天菜单首项。未验模型生成、系统应用、跨工作树和并发点击。'
        }
      ]
    },
    async ({ workbenchPage: page, seededRepoPath, registerPostElectronShutdownCleanup }, info) => {
      const proof = await evidence(page, info)
      try {
        const chat = await setupChatFile(
          page,
          seededRepoPath,
          html,
          split,
          registerPostElectronShutdownCleanup,
          initial
        )
        await proof.check(
          '查看聊天回复',
          `单窗格显示正式稿链接，展示方式为${split ? '分屏' : mode}。`,
          chat.link,
          chat.baseline,
          [`M097/${placement}`]
        )
        let right: string | undefined
        if (neighbor) {
          right = await page.evaluate(() => {
            const store = window.__store!
            const state = store.getState()
            const tree = state.activeWorktreeId!
            const left = state.activeGroupIdByWorktree[tree]!
            const id = state.createEmptySplitGroup(tree, left, 'right', { landing: true })
            if (!id) {
              throw new Error('无法准备右窗格')
            }
            store.getState().focusGroup(tree, left)
            return id
          })
          const pane = page.locator(`[data-tab-group-body-id="${right}"]`)
          await proof.check(
            '确认右侧空窗格',
            '聊天仍在左侧，右窗格为空。',
            pane,
            async () => {
              await expect(pane).toBeVisible()
              await expect(chat.link).toBeVisible()
              const before = await page.evaluate((id) => {
                const s = window.__store!.getState()
                return s.groupsByWorktree[s.activeWorktreeId!]?.find((g) => g.id === id)
              }, right)
              expect(before).toMatchObject({ activeTabId: null, tabOrder: [] })
              expect((await pane.boundingBox())!.x).toBeGreaterThan(
                (await chat.link.boundingBox())!.x
              )
              return '右侧已有空窗格，标签数 0，左边仍显示正式稿链接。'
            },
            ['M097/split/neighbor']
          )
        }
        await proof.check(
          '点击文件链接',
          `弹出菜单，首项为${target}。`,
          chat.menu,
          chat.inspectMenu,
          [`M097/${kind}`]
        )
        await proof.check(
          '选择首项打开文件',
          `${location}的${target}显示正式稿正文，原聊天标签仍在。`,
          chat.target,
          async () => {
            const result = await chat.open()
            if (!right) {
              return result
            }
            const actual = await page.evaluate(() => {
              const s = window.__store!.getState()
              return s.layoutByWorktree[s.activeWorktreeId!]
            })
            expect(actual).toMatchObject({ second: { groupId: right } })
            return `${result}实际使用的是打开前已有的右窗格。`
          },
          [kind, placement].map((key) => `M097/${key}`)
        )
        if (!split) {
          await proof.check(
            '切回原聊天',
            '原窗格再次显示同一条回复及文件链接。',
            chat.link,
            chat.returnToChat,
            [`M097/${placement}`]
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}
