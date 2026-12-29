import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { setupChatFile } from '../../support/chat-files'
import { prepareWorktree } from '../../support/card'
import { evidence } from '../../support/evidence'
import { git, versionTest, notes } from '../../support/version-projects'

const branch = 'review-chat'
const test = versionTest(
  (repo) => git(repo, 'worktree', 'add', '-b', branch, `${repo}-review`, 'main'),
  2
)
const steps = [
  '查看主工作树聊天链接',
  '切换到审阅工作树查看同名链接',
  '点击审阅工作树的链接',
  '选择首项打开审阅稿',
  '切回主工作树查看原聊天',
  '点击主工作树的同名链接',
  '选择首项打开主树稿'
]
const ids = ['M097/html/switch']
for (const html of [true, false]) {
  const format = html ? 'HTML' : 'Markdown'
  const name = html ? 'report.html' : 'report.md'
  const destination = html ? '内置浏览器' : '编辑器'
  test(
    `M097-${html ? '09' : '10'} · 切换工作树后打开同名 ${format}，两边都显示各自正文`,
    notes(
      'M097',
      { 'html/switch': steps },
      `切换工作树后点聊天里的同名链接，分别在${destination}核对正文。`,
      `两棵本地工作树各有一份 ${name} 和对应聊天记录，正文标记各异，均未打开文件。`,
      '核对切换后再点链接的结果，不验点击过程中切换或真实模型生成。'
    ),
    async ({ workbenchPage: page, projects, registerPostElectronShutdownCleanup }, info) => {
      const review = await prepareWorktree(page, projects.A, '审阅工作树', branch)
      const mainId = await page.evaluate(
        (repo) => {
          const state = window.__store!.getState()
          const tree = Object.values(state.worktreesByRepo)
            .flat()
            .find((t) => t.isMainWorktree && t.path.replaceAll('\\', '/') === repo)
          if (!tree) {
            throw new Error('主工作树未找到')
          }
          return tree.id
        },
        projects.A.replaceAll('\\', '/')
      )
      expect(mainId).not.toBe(review.id)
      const main = page.locator(
        `[data-worktree-sidebar] [role=option][data-worktree-id="${mainId}"]`
      )
      async function activate(id: string) {
        await (id === mainId ? main : review.card).click()
        await expect
          .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
          .toBe(id)
      }
      async function targets(id: string) {
        return page.evaluate((id) => {
          const state = window.__store!.getState()
          return (state.unifiedTabsByWorktree[id] ?? [])
            .filter((t) => t.contentType === 'browser' || t.contentType === 'editor')
            .map((t) => ({ kind: t.contentType, id: t.id }))
        }, id)
      }
      await activate(mainId)
      const original = await setupChatFile(
        page,
        projects.A,
        html,
        false,
        registerPostElectronShutdownCleanup
      )
      const proof = await evidence(page, info)
      try {
        await proof.check(
          steps[0],
          `主工作树聊天里有正式稿链接，尚未打开 ${name}。`,
          original.link,
          async () => {
            expect(await targets(mainId)).toEqual([])
            return original.baseline()
          },
          ids
        )
        await activate(review.id)
        const second = await setupChatFile(
          page,
          review.dir,
          html,
          false,
          registerPostElectronShutdownCleanup
        )
        await proof.check(
          steps[1],
          '审阅工作树显示自己的聊天，两个工作树均未打开文件。',
          second.link,
          async () => {
            await expect(original.link).toBeHidden()
            expect(await targets(mainId)).toEqual([])
            expect(await targets(review.id)).toEqual([])
            return second.baseline()
          },
          ids
        )
        await proof.check(
          steps[2],
          `菜单指向 ${name}，首项为${destination}。`,
          second.menu,
          second.inspectMenu,
          ids
        )
        let kept: Awaited<ReturnType<typeof targets>>
        await proof.check(
          steps[3],
          '当前工作树打开审阅稿，主工作树仍无文件标签。',
          second.target,
          async () => {
            const result = await second.open()
            kept = await targets(review.id)
            expect(kept).toHaveLength(1)
            expect(await targets(mainId)).toEqual([])
            return `${result}主工作树文件和网页标签为 0。`
          },
          ids
        )
        await proof.check(
          steps[4],
          '回到原聊天，审阅工作树的文件标签仍保留。',
          original.link,
          async () => {
            await activate(mainId)
            await expect(original.link).toBeVisible()
            expect(await targets(review.id)).toEqual(kept)
            expect(await targets(mainId)).toEqual([])
            return '主树聊天恢复，未打开网页或文件，审阅工作树原标签保留。'
          },
          ids
        )
        await proof.check(
          steps[5],
          `菜单也指向 ${name}，首项为${destination}。`,
          original.menu,
          original.inspectMenu,
          ids
        )
        await proof.check(
          steps[6],
          '主树稿正文匹配，审阅工作树的原标签不变。',
          original.target,
          async () => {
            const result = await original.open()
            expect(await targets(review.id)).toEqual(kept)
            expect(await targets(mainId)).toHaveLength(1)
            expect(await targets(mainId)).not.toEqual(kept)
            return `${result}两树各有独立的文件或网页标签。`
          },
          ids
        )
      } finally {
        await proof.close()
      }
    }
  )
}
