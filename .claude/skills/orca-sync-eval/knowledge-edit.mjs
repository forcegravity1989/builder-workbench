import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertFixture } from './fixture.mjs'
import { requireFixture, until } from './support.mjs'

export async function knowledgeEdit(ctx, { repo }) {
  assertFixture(repo)
  const { page } = ctx
  const file = path.join(repo, 'README.md')
  requireFixture(!lstatSync(file, { throwIfNoEntry: false }), '知识库夹具要求 README.md 尚未创建')
  const original = '# Monica KB fixture'
  const expected = `${original}\nmonica-kb-${randomUUID()}`
  writeFileSync(file, original, { flag: 'wx' })

  ctx.step('从已登记仓库的终端切到知识库，打开用户 README 源码')
  const activePath = await page.evaluate(() => {
    const state = window.__store.getState()
    return state.worktreesByRepo[state.activeRepoId]?.find(
      (tree) => tree.id === state.activeWorktreeId
    )?.path
  })
  requireFixture(
    activePath && path.resolve(activePath).toLowerCase() === path.resolve(repo).toLowerCase(),
    '活动工作树与知识库夹具不符'
  )
  await page.evaluate(() => window.__store.getState().setActiveView('terminal'))
  await page.waitForFunction(() => window.__store.getState().activeView === 'terminal')
  await page.getByRole('button', { name: '知识库', exact: true }).click()
  await page.getByText('用户文档', { exact: true }).filter({ visible: true }).click()

  const openReadme = async () => {
    const group = page.locator('.wb-kb .kb-sec-toggle:visible')
    if ((await group.getAttribute('aria-expanded')) === 'false') {
      await group.click()
    }
    await page.getByRole('button', { name: 'README.md', exact: true }).click()
    await page.getByText('源码', { exact: true }).filter({ visible: true }).click()
    const editor = page.locator('.wb-kb .kb-ed-pane textarea:visible')
    await editor.waitFor()
    return editor
  }

  let editor = await openReadme()
  ctx.check('源码初值与夹具一致', (await editor.inputValue()) === original)
  ctx.step('键盘追加合成文字并写回仓库')
  await editor.press('Control+End')
  await editor.press('Enter')
  await editor.pressSequentially(expected.split('\n').at(-1))
  ctx.check('追加字符进入文档编辑器', (await editor.inputValue()) === expected)
  await ctx.shot('知识库源码输入', editor)
  await page.getByRole('button', { name: '写回仓库', exact: true }).click()
  const disk = await until(() => {
    const value = readFileSync(file, 'utf8')
    return value.trimEnd() === expected && value
  })
  ctx.check('对应仓库的 README 独立读回新增内容', disk.trimEnd() === expected, disk)

  await page.getByRole('button', { name: '← 清单', exact: true }).click()
  editor = await openReadme()
  const reopened = await editor.inputValue()
  ctx.check('从清单重开同一 README 后读回已保存内容', reopened.trimEnd() === expected, reopened)
  await ctx.shot('重开后读回的源码', editor)
}
