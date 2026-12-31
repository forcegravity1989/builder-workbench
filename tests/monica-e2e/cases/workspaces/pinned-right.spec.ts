import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { browserGroup, tabMenu } from '../../support/close-right'
import { evidence, test } from '../../support/evidence'
import { notes } from '../../support/version-projects'

const open = '右击固定的终端，选择关闭右侧标签'
const close = '确认关闭并查看右侧保留的手册和批注'
const points = ['M233/right/pinned']

test(
  'M233-03 · 从固定终端关闭右侧标签，保留同组已固定的工作手册',
  notes(
    'M233',
    { 'right/pinned': [open, close] },
    '从两个固定标签中的第一个发起关闭，查同一组内普通页与固定页的去留。',
    '终端和工作手册已固定，右边另有两页附录和待发批注，下方有独立网页。',
    '检查固定标签、批注和另一窗格，未验跨窗口拖动。'
  ),
  async ({ workbenchPage: page }, info) => {
    const menu = await tabMenu(page)
    const { anchor, first, second, draft, other, read } = await browserGroup(
      page,
      menu.tree,
      menu.terminal.groupId
    )
    const fixed = [menu.terminal.entityId, anchor]
    const pins = () =>
      page.evaluate(
        (tree) =>
          window
            .__store!.getState()
            .unifiedTabsByWorktree[tree].filter((t) => t.isPinned)
            .map((t) => t.entityId)
            .sort(),
        menu.tree
      )
    for (const id of fixed) {
      await page.evaluate(
        ({ id, tree }) => {
          const state = window.__store!.getState()
          const tab = state.unifiedTabsByWorktree[tree].find((t) => t.entityId === id)!
          state.pinTab(tab.id)
        },
        { id, tree: menu.tree }
      )
      await expect.poll(pins).toContain(id)
    }
    const proof = await evidence(page, info)
    async function check(extra: string[]) {
      await expect.poll(pins).toEqual([...fixed].sort())
      await expect.poll(read).toEqual({
        source: [...fixed, ...extra, draft],
        other: [[other]],
        browsers: [anchor, ...extra, draft, other].sort(),
        notes: ['请保留这条批注']
      })
      for (const id of [...fixed, ...extra, draft, other]) {
        await expect(menu.tab(id)).toBeVisible()
      }
      const result = await read()
      return `原窗格共 ${result.source.length} 页，固定 ${(await pins()).length} 页，另一窗格有 ${result.other[0].length} 页，批注「${result.notes?.[0]}」。`
    }
    try {
      await proof.check(
        '核对固定终端右侧的标签顺序',
        '紧邻终端的是固定手册，之后才是两页附录与批注。',
        menu.strip,
        () => check([first, second])
      )
      await proof.check(
        open,
        '弹出关闭右侧标签确认。',
        menu.dialog,
        () => menu.request(menu.terminal.entityId),
        points
      )
      await proof.check(
        close,
        '仅两页附录消失，固定终端和手册、待发批注及另一窗格均保留。',
        menu.strip,
        async () => {
          await menu.dialog.getByRole('button', { name: /^(关闭标签页|Close tabs)$/i }).click()
          await expect(menu.dialog).toBeHidden()
          for (const id of [first, second]) {
            await expect(menu.tab(id)).toHaveCount(0)
          }
          return check([])
        },
        points
      )
    } finally {
      await proof.close()
    }
  }
)
