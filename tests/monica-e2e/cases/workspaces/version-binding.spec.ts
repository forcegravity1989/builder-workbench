import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { prepareWorktree } from '../../support/card'
import {
  bound,
  directory,
  expandProject,
  expand,
  git,
  notes,
  plan,
  release,
  versionTest
} from '../../support/version-projects'

const test = versionTest((repo) => {
  plan(repo, 'v7.1')
  plan(repo, 'v7.2', 2)
  for (const branch of ['workbench-e2e-secondary', 'bw/v7.1/plan', 'bw/v7.2/acceptance']) {
    git(repo, 'worktree', 'add', '-b', branch, `${repo}-${branch.split('/').pop()}`, 'main')
  }
})

test(
  'M044-01 · 打开版本绑定，普通工作树可选用途，计划和验收分支的用途已固定',
  notes(
    'M044',
    {
      'choose/plan': '查看计划分支的绑定选项',
      'choose/acceptance': '查看验收分支的绑定选项',
      'choose/linked': '右键查看唯一关联议题的绑定选项',
      'choose/multiple': ['右键查看多张关联议题的绑定选项', '选择第二张关联议题'],
      'choose/manual': '查看普通树的绑定选项',
      'move/bind': '绑定第一版目标',
      'move/change': '改绑第二版目标',
      'move/remove': '解除第二版绑定'
    },
    '比较三棵树的右键选项，给无会话的普通树更改归属，解除后分别关联一张和两张议题。',
    '两版已合入的计划各有一个目标，两棵流程分支未绑定。测试议题仅有编号和示例地址，未指定当前议题。',
    '流程分支和关联议题只查看选项，不保存。未验议题写回、子树和已有会话的保留。'
  ),
  async ({ workbenchPage: page, projects }, info) => {
    const { A, repos, side } = await directory(page, projects)
    await expandProject(A)
    const tree = await prepareWorktree(page, projects.A, '试用说明工作区')
    const dialog = page.getByRole('dialog', { name: /^(绑定版本|更改版本绑定)$/ })
    const version = dialog.locator('#wb-bind-version')
    const purpose = dialog.locator('#wb-bind-workflow')
    const goal = dialog.locator('#wb-bind-goal')
    const menu = async (id: string, action: string) => {
      await side.locator(`[role=option][data-worktree-id="${id}"]`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: action, exact: true }).click()
    }
    const unstarted = async () => {
      expect(tree.read()).toEqual(tree.before)
      expect(
        await page.evaluate(
          (id) => (window.__store!.getState().tabsByWorktree[id] ?? []).length,
          tree.id
        )
      ).toBe(0)
    }
    const proof = await evidence(page, info)
    try {
      await unstarted()
      for (const [flow, label, v] of [
        ['plan', '计划', 'v7.1'],
        ['acceptance', '验收', 'v7.2']
      ]) {
        const id = await page.evaluate(
          ({ repo, branch }) =>
            window
              .__store!.getState()
              .worktreesByRepo[repo].find((t) => t.branch?.replace(/^refs\/heads\//, '') === branch)
              ?.id,
          { repo: repos[0], branch: `bw/${v}/${flow}` }
        )
        if (!id) {
          throw new Error(`未加载${label}分支`)
        }
        await proof.check(
          `查看${label}分支的绑定选项`,
          '版本沿用分支名，用途固定，无需选择目标或议题。',
          dialog,
          async () => {
            await menu(id, '绑定版本…')
            await expect(version).toHaveText(v)
            await expect(dialog.getByText(label, { exact: true })).toBeVisible()
            await expect(
              dialog.locator('#wb-bind-workflow,#wb-bind-goal,#wb-bind-issue,#wb-bind-attachment')
            ).toHaveCount(0)
            return await dialog.innerText()
          },
          [`M044/choose/${flow}`]
        )
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      }
      await proof.check(
        '查看普通树的绑定选项',
        '可选择版本、用途和目标，默认用途为目标工作区。',
        dialog,
        async () => {
          await menu(tree.id, '绑定版本…')
          await expect(version).toBeEnabled()
          await expect(purpose).toHaveText('目标工作区')
          await expect(purpose).toBeEnabled()
          await expect(goal).toBeVisible()
          return await dialog.innerText()
        },
        ['M044/choose/manual']
      )
      for (const [v, action, key] of [
        ['v7.1', '绑定第一版目标', 'bind'],
        ['v7.2', '改绑第二版目标', 'change']
      ]) {
        const { title, group } = release(A, v)
        const card = group.locator(`[role=option][data-worktree-id="${tree.id}"]`)
        await proof.check(
          action,
          '原树只在所选目标中出现，分支、提交不变，无新增会话。',
          card,
          async () => {
            if (key === 'change') {
              await menu(tree.id, '更改版本绑定…')
              await expect(version).toHaveText('v7.1')
            }
            await version.press('Enter')
            await page.getByRole('option', { name: v, exact: true }).press('Enter')
            await goal.press('Enter')
            await page.getByRole('option', { name: /试用说明/ }).press('Enter')
            await dialog.getByRole('button', { name: '保存绑定' }).press('Enter')
            await expect(dialog).toBeHidden()
            await expand(title)
            await expand(group.getByRole('button', { name: `${v} G1 目标目录展开或收起` }))
            await expect(card).toBeVisible()
            await expect(side.locator(`[role=option][data-worktree-id="${tree.id}"]`)).toHaveCount(
              1
            )
            await expect(card).toHaveAttribute(
              'data-worktree-section-key',
              `version:${v}:goal:manual`
            )
            expect(await bound(page, repos[0], v)).toMatchObject([
              { id: tree.id, workflow: 'goal' }
            ])
            if (key === 'change') {
              const previous = release(A, 'v7.1')
              await expand(previous.title)
              await expect(previous.group.locator(`[data-worktree-id="${tree.id}"]`)).toHaveCount(0)
              expect(await bound(page, repos[0], 'v7.1')).toEqual([])
            }
            await unstarted()
            return `${v} 目标目录中的原树为 ${await card.innerText()}，会话数为 0。`
          },
          [`M044/move/${key}`]
        )
      }
      await proof.check(
        '解除第二版绑定',
        '同一棵树回到项目区，不再出现在版本下，Git 记录和会话数不变。',
        tree.card,
        async () => {
          await menu(tree.id, '解除版本绑定')
          await expect(A.locator(`[data-worktree-id="${tree.id}"]`)).toHaveCount(0)
          await expect(tree.card).toBeVisible()
          await expect
            .poll(() =>
              page.evaluate(
                (id) =>
                  window.__store!.getState().getKnownWorktreeById(id)?.workbenchVersionBinding ??
                  null,
                tree.id
              )
            )
            .toBeNull()
          await unstarted()
          return `当前无绑定，项目区显示 ${await tree.card.innerText()}，分支 ${tree.read().branch}`
        },
        ['M044/move/remove']
      )
      const attachment = dialog.locator('#wb-bind-attachment')
      for (const multiple of [false, true]) {
        // A number and URL without a title model an attachment without a preselected rich issue.
        const numbers = multiple ? [71, 72] : [71]
        await page.evaluate(
          async ({ id, numbers }) => {
            const s = window.__store!.getState()
            const result = await s.updateWorktreeMeta(
              id,
              {
                linkedItems: numbers.map((number) => ({
                  provider: 'github' as const,
                  type: 'issue' as const,
                  number,
                  url: `https://example.invalid/project/issues/${number}`
                }))
              },
              { executionHostId: 'local' }
            )
            if (!result.ok) {
              throw new Error(result.error)
            }
          },
          { id: tree.id, numbers }
        )
        const links = () =>
          page.evaluate((id) => {
            const current = window.__store!.getState().getKnownWorktreeById(id)
            return {
              numbers: current?.linkedItems?.map((item) => item.number),
              selected: current?.linkedWorkItem?.number ?? null,
              bound: current?.workbenchVersionBinding ?? null
            }
          }, tree.id)
        const initial = { numbers, selected: null, bound: null }
        await expect.poll(links).toEqual(initial)
        const key = multiple ? 'M044/choose/multiple' : 'M044/choose/linked'
        await proof.check(
          multiple ? '右键查看多张关联议题的绑定选项' : '右键查看唯一关联议题的绑定选项',
          multiple
            ? '用途固定为 Issue 工作区，只提供已关联的 71 和 72。'
            : '用途固定为 Issue 工作区，直接显示 71，无需再选议题。',
          multiple ? page.getByRole('listbox') : dialog,
          async () => {
            await menu(tree.id, '绑定版本…')
            await expect(dialog.getByText('Issue 工作区', { exact: true })).toBeVisible()
            await expect(dialog.locator('#wb-bind-workflow,#wb-bind-issue')).toHaveCount(0)
            if (!multiple) {
              await expect(attachment).toHaveCount(0)
              await expect(dialog.getByText('#71', { exact: true })).toBeInViewport()
              return '唯一关联的 #71 直接显示，未出现用途或议题选择框。'
            }
            await expect(attachment).toHaveText('选择已关联的 Issue')
            await attachment.click()
            const choices = page.getByRole('listbox').getByRole('option')
            await expect(choices).toHaveCount(2)
            for (const number of numbers) {
              await expect(
                choices.filter({
                  hasText: `#${number} · https://example.invalid/project/issues/${number}`
                })
              ).toBeVisible()
            }
            return `仅可从已有议题选择，共 ${await choices.count()} 项，编号为 71 和 72。`
          },
          [key]
        )
        if (multiple) {
          await proof.check(
            '选择第二张关联议题',
            '选择框只保留 72，未提交绑定。',
            dialog,
            async () => {
              await page.getByRole('option', { name: /^#72/ }).click()
              await expect(attachment).toHaveText('#72 · https://example.invalid/project/issues/72')
              await expect.poll(links).toEqual(initial)
              return '本次选择为 #72，两条原关联未改变。'
            },
            [key]
          )
        }
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect.poll(links).toEqual(initial)
        await unstarted()
      }
    } finally {
      await proof.close()
    }
  }
)
