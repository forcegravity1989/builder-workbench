import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { notes, trees } from '../../support/version-projects'
import { memberVersionTest as test, memberVersion } from '../../support/task-version-members'
import { blankTerminal, renameIssue } from '../../support/task-workspace'

type Ui = Awaited<ReturnType<typeof memberVersion>>
const setup =
  'Business 下甲乙各有独立 Git 仓，仅作成员登记。隔离的 GitHub 数据源为两仓返回同号议题。'
async function ordinary(ui: Ui, both: boolean) {
  await ui.global.click()
  await expect(ui.other).toBeVisible()
  await ui.picker.click()
  await ui.choice('member-beta').click()
  if (both) {
    await ui.choice('member-alpha').click()
  }
  await ui.choice('project-A').click()
  if (await ui.menu.isVisible()) {
    await ui.picker.page().keyboard.press('Escape')
  }
  await expect(ui.other).toHaveCount(0)
  await expect(ui.beta).toBeVisible()
  await (both ? expect(ui.alpha).toBeVisible() : expect(ui.alpha).toHaveCount(0))
  expect(await ui.scope()).toBeFalsy()
}

const remove = '保留磁盘仓库和两条议题，只解除乙的成员关系，再重进项目筛选'
const refresh = '重新刷新甲的同号议题并打开正文'
test(
  'M223-02 · 移除乙后任务筛选和刷新均不再引用旧成员',
  notes(
    'M223',
    { 'identity/removed': [remove, refresh] },
    '先让甲乙同号议题同时进入全局任务缓存，再从项目移除乙。',
    setup,
    '调用本机项目更新入口移除并还原成员，提供方保留两份应答。未测设置按钮、真实服务或编辑。',
    true
  ),
  async ({ workbenchPage: page, electronApp, projects }, info) => {
    const ui = await memberVersion(page, electronApp, projects)
    const proof = await evidence(page, info)
    const parent = ui.initial.find((r) => r.displayName === 'Business')!.id
    const original = await page.evaluate((id) => {
      const s = window.__store!.getState()
      const project = s.projects.find(
        (p) => p.id === s.projectHostSetups.find((h) => h.repoId === id)?.projectId
      )
      if (!project?.members) {
        throw new Error('找不到父项目的成员清单')
      }
      return { id: project.id, members: project.members }
    }, parent)
    const save = async (members: typeof original.members) => {
      const actual = await page.evaluate(
        async ({ id, members }) => {
          const store = window.__store!
          await store.getState().updateProject(id, { members }, 'local')
          await store.getState().fetchRepos({ runtimeEnvironmentId: null })
          return store
            .getState()
            .projects.find((p) => p.id === id)
            ?.members?.map((m) => m.id)
            .sort()
        },
        { id: original.id, members }
      )
      expect(actual).toEqual(members.map((m) => m.id).sort())
    }
    let changed = false
    let queriesAfterRemoval = 0
    try {
      await ordinary(ui, true)
      const { byId, queries } = await ui.probe.jsonValue()
      expect(queries.map((id) => byId[id])).toEqual(
        expect.arrayContaining(['member-alpha', 'member-beta'])
      )
      const keep = original.members.filter((m) => m.displayName !== 'member-beta')
      expect(keep).toHaveLength(original.members.length - 1)
      await proof.check(
        remove,
        '仅甲仍在候选中，乙的成员编号已从本机项目清单消失。',
        ui.menu,
        async () => {
          await ui.wall.click()
          changed = true
          await save(keep)
          queriesAfterRemoval = await ui.probe.evaluate((s) => s.queries.length)
          await ui.global.click()
          await ui.picker.click()
          await expect(ui.choice('member-alpha')).toBeVisible()
          await expect(ui.choice('member-beta')).toHaveCount(0)
          return ui.menu.innerText()
        },
        ['M223/identity/removed']
      )
      const body = page.getByText('成员正文 member-alpha #31', { exact: true })
      await proof.check(
        refresh,
        '刷新只查甲，甲的正文可见，乙的旧标题消失，两仓主树仍在。',
        body,
        async () => {
          await page.keyboard.press('Escape')
          await expect(ui.alpha).toBeVisible()
          const mark = await ui.probe.evaluate((s) => s.queries.length)
          await page
            .getByRole('button', { name: /^(刷新 GitHub 工作|Refresh GitHub work)$/ })
            .click()
          const batch = async () =>
            (await ui.probe.jsonValue()).queries.slice(mark).map((id) => byId[id])
          await expect.poll(batch).toContain('member-alpha')
          await expect(ui.beta).toHaveCount(0)
          await ui.alpha.click()
          await expect(body).toBeVisible()
          expect(
            (await ui.probe.jsonValue()).queries.slice(queriesAfterRemoval).map((id) => byId[id])
          ).not.toContain('member-beta')
          expect(ui.paths.map((p) => trees(p))).toEqual(ui.before)
          expect(await ui.read()).toEqual(ui.initial)
          return body.innerText()
        },
        ['M223/identity/removed']
      )
    } finally {
      try {
        if (changed) {
          await save(original.members)
        }
      } finally {
        await proof.close()
        await ui.close(info)
      }
    }
  }
)

const create = '从全局任务乙的第 31 号议题确认创建，核对侧栏与两仓的实际工作树'
test(
  'M224-02 · 普通开工在父项目创建双仓工作树',
  notes(
    'M224',
    { 'start/ordinaryTree': create },
    '全局只看乙，从普通议题启动空白终端。',
    setup,
    '隔离任务来源，主机清单与 Git 读回使用真实本机临时项目。未验目标补加、绑定或重启。',
    true
  ),
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const ui = await memberVersion(page, electronApp, projects)
    const proof = await evidence(page, info)
    const parent = ui.initial.find((r) => r.displayName === 'Business')!.id
    const name = 'member-issue-31'
    const catalog = () =>
      page.evaluate(
        async (repoId) => (await window.api.worktrees.listDetected({ repoId })).worktrees,
        parent
      )
    const label = page
      .locator('[data-worktree-sidebar] [data-worktree-title-inline-rename]')
      .filter({ hasText: name })
    try {
      await ordinary(ui, false)
      const before = await catalog()
      expect(before.some((t) => t.displayName === name)).toBe(false)
      await proof.check(
        create,
        '父项目只新增一个该名称的工作树，两个成员分别新增对应 Git 检出，原主树与项目登记不变。',
        label,
        async () => {
          const row = page.locator('[role=button]').filter({ has: ui.beta })
          await row.hover()
          await row.locator('[data-contextual-tour-target="tasks-start-workspace"]').click()
          await expect(ui.dialog).toBeVisible()
          await expect(ui.dialog.locator('[data-workspace-source-pill]')).toContainText('交付清单')
          expect(await page.evaluate(() => window.__store!.getState().modalData)).toMatchObject({
            initialRepoId: parent,
            linkedWorkItem: {
              number: 31,
              provider: 'github',
              url: 'https://github.com/monica-fixture/member-beta/issues/31'
            }
          })
          await blankTerminal(page, ui.dialog)
          await renameIssue(ui.dialog, name)
          await ui.dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i }).click()
          await expect(ui.dialog).toBeHidden({ timeout: 30000 })
          await expect(label).toBeVisible({ timeout: 30000 })
          const added = (await catalog()).filter((t) => !before.some((old) => old.id === t.id))
          expect(added).toHaveLength(1)
          const tree = added[0]
          expect(tree).toMatchObject({ displayName: name, repoId: parent })
          await expect(
            page.locator(
              `[data-worktree-sidebar] [role=option][data-worktree-id="${tree.id}"] [data-worktree-title-inline-rename]`
            )
          ).toHaveText(name)
          expect(tree.taskFolderMembers).toHaveLength(2)
          expect(tree.taskFolderRoot).toBeTruthy()
          const dirs = ui.paths.map((source, i) => {
            const member = tree.taskFolderMembers!.find(
              (m) => path.relative(source, m.sourcePath) === ''
            )!
            expect(member.kind).toBe('git')
            expect(path.relative(tree.taskFolderRoot!, member.checkoutPath)).not.toMatch(/^\.\./)
            expect(path.relative(tree.taskFolderRoot!, member.checkoutPath)).toBe(
              path.normalize(member.relativePath)
            )
            const existing = ui.before[i]
            const now = trees(source)
            expect(now).toEqual(expect.arrayContaining(existing))
            expect(now).toHaveLength(existing.length + 1)
            const checkout = now.find((t) => !existing.some((old) => old.dir === t.dir))!
            expect(path.relative(checkout.dir, member.checkoutPath)).toBe('')
            return checkout.dir
          })
          expect(new Set(dirs).size).toBe(2)
          expect(await ui.read()).toEqual(ui.initial)
          return `Business / ${name}，两仓新增检出为 ${dirs.join('、')}`
        },
        ['M224/start/ordinaryTree']
      )
    } finally {
      await proof.close()
      await ui.close(info)
    }
  }
)
