import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { projectTest as test } from '../../support/project-links'
import { previewPlacement, snapshot } from '../../support/browser-placement'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const names = ['first-preview.txt', 'second-preview.txt']
const steps = names.map((name) => `单击文件树中的 ${name}`)

test(
  'M096-25 · 连续单击文件在右侧预览，左侧终端保持可见',
  {
    annotation: [
      ...pointNotes('M096', { 'split/treeClick': steps }),
      { type: '场景', description: '连续单击两个文件，检查右窗格复用。' },
      { type: '前提', description: '单个终端窗格，已选分屏展示。' },
      { type: '环境', description: '本机工作树' },
      { type: '范围', description: '本地文本文件，默认开启预览标签。' }
    ]
  },
  async ({ workbenchPage: page, projects }, info) => {
    for (const name of names) {
      await writeFile(path.join(projects.A, name), name)
    }
    await openFileExplorer(page)
    const check = await previewPlacement(page, 'split')
    await check.prepare()
    const initial = await snapshot(page)
    const [left] = initial.groups
    const proof = await evidence(page, info)
    let right: string | undefined
    try {
      for (const [index, name] of names.entries()) {
        const header = page.locator('.editor-header-path:visible').filter({ hasText: name })
        await proof.check(
          steps[index],
          '左侧终端保留，右侧仅有一个文件预览。',
          header,
          async () => {
            await page
              .locator('[data-orca-explorer-shell] [data-file-explorer-row]')
              .filter({ has: page.getByText(name, { exact: true }) })
              .click()
            await expect(header).toBeVisible()
            const state = await snapshot(page)
            expect(state.tree).toBe(initial.tree)
            expect(state.groups).toHaveLength(2)
            expect(state.groups.find((g) => g.id === left.id)?.activeTabId).toBe(left.activeTabId)
            const destination = state.groups.find((g) => g.id !== left.id)!
            right ??= destination.id
            expect(destination.id).toBe(right)
            expect(destination.tabOrder).toEqual([destination.activeTabId])
            expect(state.layout).toMatchObject({
              direction: 'horizontal',
              first: { groupId: left.id },
              second: { groupId: right }
            })
            await expect(page.locator(`[data-tab-group-body-id="${left.id}"]`)).toBeVisible()
            await expect(
              page.locator(`[data-tab-group-body-id="${right}"]`).locator(header)
            ).toBeVisible()
            return `原终端仍在左侧，右侧显示 ${name}。`
          },
          ['M096/split/treeClick']
        )
      }
    } finally {
      await proof.close()
    }
  }
)
