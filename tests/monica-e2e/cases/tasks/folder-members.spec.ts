import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { git, notes } from '../../support/version-projects'

const test = taskTest((root) => {
  const c = path.join(root, 'project-C')
  git(root, 'init', '--initial-branch=main', c)
  git(c, 'commit', '--allow-empty', '-m', 'Seed project C')
  git(c, 'remote', 'add', 'origin', 'https://codehub.example.invalid/fixture/project-C.git')
})

test(
  'M218-01 · 从全局任务页改选父目录成员，浏览议题不增加项目',
  notes(
    'M218',
    {
      'scope/global': '展开全局任务的项目筛选',
      'scope/manual': '从 A 改成只看 B',
      'scope/browse': '核对浏览后的登记清单'
    },
    'A 已独立登记。仅把 B、C 随父目录导入，从 A 的任务页改选 B。',
    '临时 Git 仓，原生多仓导入。隔离主进程为 A、B 返回同号议题。',
    '只验全局筛选和浏览。未验卡片预选、开工登记、补加后的选择和真实服务。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const parentPath = path.dirname(projects.B)
    const imported = await page.evaluate(
      (args) =>
        window.__store!.getState().importNestedRepos({
          ...args,
          groupName: 'Business',
          mode: 'project',
          runtimeEnvironmentId: null
        }),
      { parentPath, projectPaths: [projects.B, path.join(parentPath, 'project-C')] }
    )
    expect(imported).toMatchObject({ importedCount: 1, failedCount: 0 })
    const readCatalog = () =>
      page.evaluate(async () => {
        const store = window.__store!
        await store.getState().fetchRepos({ runtimeEnvironmentId: null })
        const state = store.getState()
        const folder = state.repos.find(
          (repo) => repo.kind === 'folder' && repo.displayName === 'Business'
        )
        const setup = state.projectHostSetups.find((row) => row.repoId === folder?.id)
        const project = state.projects.find((row) => row.id === setup?.projectId)
        const members = project?.members?.filter((row) => row.kind === 'git' && !row.repoId)
        const b = members?.find((row) => row.displayName === 'project-B')
        return {
          A: state.repos.find((repo) => repo.displayName === 'project-A')?.id,
          B: folder && b ? `member:${folder.id}:${b.id}` : undefined,
          names: members?.map((row) => row.displayName).sort()
        }
      })
    await expect.poll(readCatalog).toMatchObject({ names: ['project-B', 'project-C'] })
    const { A, B } = await readCatalog()
    if (!A || !B) {
      throw new Error('缺少独立仓 A 或父目录成员 B')
    }
    const registered = () =>
      page.evaluate(async () =>
        (await window.api.repos.list())
          .map(({ id, displayName }) => ({ id, displayName }))
          .sort((a, b) => a.id.localeCompare(b.id))
      )
    const before = await registered()
    expect(before.map((r) => r.displayName).sort()).toEqual(['Business', 'project-A'])
    const service = await taskSources(electronApp, { A, B })
    const proof = await evidence(page, info)
    const picker = page
      .locator('[data-contextual-tour-target="tasks-search-presets"]')
      .getByRole('combobox', { name: /^(项目|Projects)$/ })
    const menu = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
    const a = page.getByRole('heading', { name: 'needle GitHub A 0', exact: true })
    const b = page.getByRole('heading', { name: 'needle CodeHub B Issue 1', exact: true })
    try {
      await proof.check(
        '展开全局任务的项目筛选',
        '当前显示 A，项目列表中 B、C 各可选一次。',
        menu,
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(picker).toContainText('project-A')
          await expect(a).toBeVisible()
          await picker.click()
          for (const name of [/project-B/, /project-C/]) {
            await expect(menu.getByRole('button', { name })).toBeEnabled()
            await expect(menu.getByRole('button', { name })).toBeVisible()
          }
          return menu.innerText()
        },
        ['M218/scope/global']
      )
      await proof.check(
        '从 A 改成只看 B',
        '筛选只显示 B，列表换成 B 的议题，A 的同号议题消失。',
        b,
        async () => {
          await service.evaluate((s) => {
            s.revision = 1
          })
          await menu.getByRole('button', { name: /project-B/ }).click()
          await menu.getByRole('button', { name: /project-A/ }).click()
          if ((await picker.getAttribute('aria-expanded')) === 'true') {
            await page.keyboard.press('Escape')
          }
          await expect(picker).toContainText('project-B')
          await expect(picker).not.toContainText(/project-[AC]|所有项目|All projects/)
          // B may already be visible during the intermediate mixed selection. Wait for B alone.
          const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
          await expect(filters.locator('[data-github-items-search-input]')).toHaveCount(0)
          await expect(filters.getByPlaceholder(/搜索 codehub|Search CodeHub/i)).toBeVisible()
          await expect(b).toBeVisible()
          await expect(page.getByRole('heading', { name: /^needle GitHub A/ })).toHaveCount(0)
          return `${await picker.innerText()}，${await b.innerText()}`
        },
        ['M218/scope/manual']
      )
      await proof.check(
        '核对浏览后的登记清单',
        '登记的仍是 A 和父目录，两个成员均未独立登记。',
        picker,
        async () => {
          const after = await registered()
          expect(after).toEqual(before)
          const sidebar = await page.evaluate(() =>
            window
              .__store!.getState()
              .repos.map((repo) => repo.id)
              .sort()
          )
          expect(sidebar).toEqual(before.map((repo) => repo.id).sort())
          await expect(b).toBeVisible()
          return after.map((row) => row.displayName).join('、')
        },
        ['M218/scope/browse']
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)
