import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectLinks, projectTest } from '../../support/project-links'
import {
  git,
  bound,
  directory,
  expandProject,
  expand,
  notes,
  release,
  trees,
  versionTest
} from '../../support/version-projects'

const version = 'v7.1'
const widthActions = (label: string) => [
  `拖动${label}页的左右分隔条`,
  `在${label}页点「收折会话栏」`,
  `在${label}页点「展开会话栏」`
]

async function checkWidth(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  label: string,
  verifyTree: () => Promise<void>
) {
  const [drag, fold, unfold] = widthActions(label)
  const points = [label === '计划' ? 'M055/width/plan' : 'M055/width/accept']
  const area = page.locator('[data-app-page-column]:visible').filter({
    has: page.getByRole('heading', { name: `版本${label}`, exact: true })
  })
  const divider = area.locator('.vc-split[role=separator][aria-orientation=vertical]')
  const collapse = area.getByRole('button', { name: '收折会话栏', exact: true })
  const expand = area.getByRole('button', { name: '展开会话栏', exact: true })
  const width = () =>
    divider.evaluate((el) => Math.round(el.previousElementSibling!.getBoundingClientRect().width))
  let resized = 0
  await proof.check(
    drag,
    '会话栏宽度随分隔条移动，当前版本和工作树不变。',
    area,
    async () => {
      await expect(divider).toBeVisible()
      const before = await width()
      const box = await divider.boundingBox()
      if (!box || before < 1) {
        throw new Error('未找到可拖动的分隔条和会话栏')
      }
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const total = await area.evaluate((el) => el.clientWidth)
      await page.mouse.move(x, y)
      await page.mouse.down()
      try {
        await page.mouse.move(x + (before < total / 2 ? 90 : -90), y, { steps: 8 })
      } finally {
        await page.mouse.up()
      }
      await expect.poll(async () => Math.abs((await width()) - before)).toBeGreaterThan(25)
      resized = await width()
      await verifyTree()
      return `${label}页会话栏由 ${before} 像素调整为 ${resized} 像素。`
    },
    points
  )
  await proof.check(
    fold,
    '分隔条消失，原页面可展开会话栏。',
    area,
    async () => {
      await collapse.click()
      await expect(expand).toBeVisible()
      await expect(divider).toBeHidden()
      await verifyTree()
      return `${label}页已收折，分隔条不可见，「展开会话栏」可见。`
    },
    points
  )
  await proof.check(
    unfold,
    '会话栏恢复拖动后的宽度，仍在原版本和工作树。',
    area,
    async () => {
      await expand.click()
      await expect(collapse).toBeVisible()
      await expect(divider).toBeVisible()
      await verifyTree()
      const restored = await width()
      expect(Math.abs(restored - resized)).toBeLessThanOrEqual(2)
      return `${label}页收折前 ${resized} 像素，展开后 ${restored} 像素，仍在 ${version} 原工作树。`
    },
    points
  )
}

function form(page: Page) {
  const dialog = page.getByRole('dialog', { name: '新建版本' })
  return { dialog, project: dialog.locator('select'), name: dialog.getByPlaceholder('例如 v0.9') }
}

for (const mode of ['single', 'change', 'outside', 'all'] as const) {
  const dual = mode !== 'single'
  const initial = mode === 'outside' ? 'project-C' : mode === 'all' ? 'project-B' : 'project-A'
  const setting = {
    all: '不筛选项目，当前在 B。',
    outside: '当前在 A，先选 C 再选 B，筛选顺序与字母顺序相反。',
    single: '只筛选项目 A，桌面窗口未最大化。',
    change: '先选项目 B，再选 A，当前在 A。'
  }[mode]
  const action =
    mode === 'all'
      ? '未筛选时新建版本'
      : mode === 'outside'
        ? '当前项目在筛选范围外时新建版本'
        : dual
          ? '在新建版本中改选项目 B'
          : '从折叠的版本栏新建版本'
  const testName =
    mode === 'all'
      ? 'M045-03 · 无项目筛选时预选当前项目 B，只有 B 新增工作区'
      : mode === 'outside'
        ? 'M045-04 · 当前项目不在筛选范围内，预选首个已选项目 C 并创建工作区'
        : dual
          ? 'M045-02 · 新建版本时从项目 A 改选 B，只有 B 新增计划和验收工作区'
          : 'M045-01 · 从折叠的版本栏新建版本，重进计划和验收保留原工作树和标签，收折再展开恢复栏宽'
  const test = projectTest
  test(
    testName,
    notes(
      'M045',
      mode === 'outside' || mode === 'all'
        ? { [`create/${mode}`]: action }
        : dual
          ? { 'create/current': action, 'create/change': action }
          : {
              'create/single': action,
              'return/plan': '重进计划工作区',
              'return/acceptance': '重进验收工作区'
            },
      '从折叠的版本栏准备计划树和验收树。',
      setting,
      dual
        ? '核对各个项目的工作树和打开的计划页面，未重新进入计划或验收。'
        : '重进计划和验收，核对原树、标签及会话栏宽度。不启动智能体，未验草稿、历史或窗口拖动。',
      dual,
      dual
        ? undefined
        : { M055: { 'width/accept': widthActions('验收'), 'width/plan': widthActions('计划') } }
    ),
    async ({ workbenchPage: page, projects, electronApp }, info) => {
      const { header, section, A, B, repos } = await directory(page, projects, dual)
      const third = path.join(path.dirname(projects.A), 'project-C')
      if (mode === 'outside') {
        git(projects.A, 'init', '--initial-branch=main', third)
        git(third, 'commit', '--allow-empty', '-m', 'seed')
        await projectLinks(page, { A: projects.A, B: third })
      }
      const thirdId =
        mode === 'outside'
          ? await page.evaluate(
              async (base) => {
                const state = window.__store!.getState()
                const repo = state.repos.find((r) => r.displayName === 'project-C')!
                await state.updateRepo(repo.id, {
                  externalWorktreeVisibility: 'show',
                  worktreeBasePath: base
                })
                await state.fetchWorktrees(repo.id)
                return repo.id
              },
              path.join(path.dirname(projects.A), 'managed-C')
            )
          : null
      const filters = thirdId ? [thirdId, repos[1]] : mode === 'all' ? [] : repos.toReversed()
      await page.evaluate((ids) => window.__store!.getState().setFilterRepoIds(ids), filters)
      if (mode === 'all') {
        const main = await page.evaluate(
          (id) => window.__store!.getState().worktreesByRepo[id].find((t) => t.isMainWorktree)!.id,
          repos[1]
        )
        await page
          .locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${main}"]`)
          .click()
      }
      const target = thirdId
        ? section
            .locator('[data-workbench-versions]')
            .filter({ has: page.getByText('project-C', { exact: true }) })
        : dual
          ? B
          : A
      const repo = thirdId ? third : dual ? projects.B : projects.A
      const id = thirdId ?? (dual ? repos[1] : repos[0])
      const { title } = release(target, version)
      const { dialog, project, name } = form(page)
      const proof = await evidence(page, info)
      try {
        await expect
          .poll(() => page.evaluate(() => window.__store!.getState().activeRepoId))
          .toBe(mode === 'all' ? repos[1] : repos[0])
        await expand(header, false)
        await proof.check(
          action,
          `默认选中 ${initial}，仅提交时所选项目新增计划和验收工作区，打开计划屏。`,
          title,
          async () => {
            expect(trees(repo)).toHaveLength(1)
            await header.hover()
            await section.getByRole('button', { name: '新建版本', exact: true }).click()
            expect(await page.evaluate(() => window.__store!.getState().filterRepoIds)).toEqual(
              filters
            )
            await expect(project.locator('option:checked')).toHaveText(initial)
            if (mode === 'change') {
              await project.selectOption({ label: 'project-B' })
              await expect(project.locator('option:checked')).toHaveText('project-B')
            }
            await name.fill(version)
            await dialog.getByRole('button', { name: '创建版本', exact: true }).click()
            await expect(dialog).toBeHidden({ timeout: 45000 })
            await expect(header).toHaveAttribute('aria-expanded', 'true')
            await expect(title).toHaveAttribute('aria-expanded', 'true')
            await expect
              .poll(async () => (await bound(page, id, version)).map((t) => t.workflow).sort())
              .toEqual(['acceptance', 'plan'])
            const rows = await bound(page, id, version)
            await expect(page.getByRole('heading', { name: '版本计划', exact: true })).toBeVisible()
            await expect(page.locator('.g3-version-bound:visible')).toHaveText(version)
            await expect
              .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
              .toBe(rows.find((t) => t.workflow === 'plan')!.id)
            const disk = trees(repo)
            expect(disk).toHaveLength(3)
            for (const tree of rows) {
              expect(disk.find((t) => t.dir === tree.dir)?.branch).toBe(
                `bw/${version}/${tree.workflow}`
              )
            }
            if (dual) {
              expect(trees(projects.A)).toHaveLength(1)
              expect(await bound(page, repos[0], version)).toEqual([])
              await expect(release(A, version).title).toHaveCount(0)
            }
            if (thirdId) {
              expect(trees(projects.B)).toHaveLength(1)
              expect(await bound(page, repos[1], version)).toEqual([])
              await expect(release(B, version).title).toHaveCount(0)
            }
            return `预选 ${initial}，实际在 ${mode === 'change' ? 'project-B' : initial} 创建 ${disk
              .slice(1)
              .map((t) => t.branch)
              .join('、')}，已打开本版计划。`
          },
          mode === 'change'
            ? ['M045/create/current', 'M045/create/change']
            : [`M045/create/${mode}`]
        )
        if (!dual) {
          const { group } = release(A, version)
          const disk = trees(repo)
          const open = async (label: string) => {
            await group.getByRole('button', { name: label, exact: true }).click()
            await expect(
              page.getByRole('heading', { name: `版本${label}`, exact: true })
            ).toBeVisible()
            await expect(
              page.locator(
                label === '计划' ? '.g3-version-bound:visible' : '.acc-version-bound:visible'
              )
            ).toHaveText(version)
          }
          const snapshot = async () =>
            (await bound(page, id, version)).sort((a, b) => a.id.localeCompare(b.id))
          await open('验收')
          const original = await snapshot()
          await expect
            .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
            .toBe(original.find((t) => t.workflow === 'acceptance')!.id)
          for (const [flow, label] of [
            ['plan', '计划'],
            ['acceptance', '验收']
          ]) {
            const before = original.find((t) => t.workflow === flow)!
            await proof.check(
              `重进${label}工作区`,
              '回到相同版本和工作树，Git 目录及两树标签不变。',
              page.getByRole('heading', { name: `版本${label}`, exact: true }),
              async () => {
                await open(label)
                await expect
                  .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
                  .toBe(before.id)
                const current = await snapshot()
                expect(current).toEqual(original)
                expect(trees(repo)).toEqual(disk)
                return `${label}版本 ${version}，仍使用 ${before.dir
                  .split('/')
                  .pop()}，终端标签数量为 ${before.tabs.length}。`
              },
              [`M045/return/${flow}`]
            )
          }
          const win = await electronApp.browserWindow(page)
          try {
            const normal = () => win.evaluate((w) => !w.isMaximized() && !w.isFullScreen())
            await expect.poll(normal, { message: '需要未最大化的桌面窗口' }).toBe(true)
            for (const [flow, label] of [
              ['acceptance', '验收'],
              ['plan', '计划']
            ]) {
              const before = original.find((t) => t.workflow === flow)!
              if (flow === 'plan') {
                await open(label)
              }
              await checkWidth(page, proof, label, async () => {
                expect(await normal()).toBe(true)
                await expect(
                  page.locator(
                    flow === 'plan' ? '.g3-version-bound:visible' : '.acc-version-bound:visible'
                  )
                ).toHaveText(version)
                expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(
                  before.id
                )
              })
              expect(await snapshot()).toEqual(original)
              expect(trees(repo)).toEqual(disk)
            }
          } finally {
            await win.dispose()
          }
        }
      } finally {
        await proof.close()
      }
    }
  )
}

const same = versionTest((a, b) => {
  for (const repo of [a, b]) {
    git(repo, 'worktree', 'add', '-b', `bw/${version}/plan`, `${repo}-side`, 'main')
  }
}, 2)
same(
  'M160-01 · 分别打开两个项目的同名版本，计划工作树都属于所选项目',
  notes(
    'M160',
    {
      'project/folders': '分别折叠两个同名版本',
      'project/trees': ['打开项目 A 的计划树', '打开项目 B 的计划树']
    },
    '从项目名下找到同名版本，再点击计划树。',
    '两个独立项目分别有一棵绑定到 v7.1 的工作树。',
    '只核对目录、活动项目与实际工作树，不访问议题。',
    true
  ),
  async ({ workbenchPage: page, projects }, info) => {
    const { A, B, repos, section } = await directory(page, projects, true)
    // The launch fixture waits for A only. B is registered later by the dual-project setup.
    const branch = `bw/${version}/plan`
    await expect
      .poll(() =>
        page.evaluate(
          ({ repos, branch }) => {
            const byRepo = window.__store!.getState().worktreesByRepo
            return repos.map((repo) =>
              byRepo[repo]?.some(
                (tree) =>
                  !tree.isMainWorktree && tree.branch?.replace(/^refs\/heads\//, '') === branch
              )
            )
          },
          { repos, branch }
        )
      )
      .toEqual([true, true])
    const ids = await page.evaluate(
      async ({ repos, version }) => {
        const store = window.__store!
        const ids = []
        for (const repo of repos) {
          const tree = store
            .getState()
            .worktreesByRepo[repo]?.find(
              (t) =>
                !t.isMainWorktree &&
                t.branch?.replace(/^refs\/heads\//, '') === `bw/${version}/plan`
            )
          if (!tree) {
            throw new Error('缺少项目工作树')
          }
          const result = await store.getState().updateWorktreeMeta(
            tree.id,
            {
              workbenchVersionBinding: { schema: 1, version, workflow: 'plan' }
            },
            { executionHostId: tree.hostId ?? 'local' }
          )
          if (!result.ok) {
            throw new Error(result.error)
          }
          ids.push(tree.id)
        }
        return ids
      },
      { repos, version }
    )
    await expandProject(A)
    await expandProject(B)
    const rows = [release(A, version), release(B, version)]
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '分别折叠两个同名版本',
        '两个项目分别有一个 v7.1，改变一个项目不改变另一个项目的展开状态。',
        section,
        async () => {
          for (const row of rows) {
            await expand(row.title)
          }
          for (const i of [0, 1]) {
            await expand(rows[i].title, false)
            await expect(rows[1 - i].title).toHaveAttribute('aria-expanded', 'true')
            await expand(rows[i].title)
          }
          return (await section.innerText()).trim()
        },
        ['M160/project/folders']
      )
      for (const i of [0, 1]) {
        const key = i === 0 ? 'A' : 'B'
        const { group } = rows[i]
        const card = group.locator(`[role=option][data-worktree-id="${ids[i]}"]`)
        await proof.check(
          `打开项目 ${key} 的计划树`,
          '当前工作树来自该项目，另一棵树不会出现在本组。',
          card,
          async () => {
            await expand(group.getByRole('button', { name: `${version} 计划会话展开或收起` }))
            await expect(
              group.locator(`[role=option][data-worktree-id="${ids[1 - i]}"]`)
            ).toHaveCount(0)
            await card.click()
            await expect(card).toHaveAttribute('aria-current', 'page')
            await expect
              .poll(() =>
                page.evaluate(() => {
                  const s = window.__store!.getState()
                  return [s.activeRepoId, s.activeWorktreeId]
                })
              )
              .toEqual([repos[i], ids[i]])
            const actual = await bound(page, repos[i], version)
            expect(actual).toMatchObject([
              { id: ids[i], workflow: 'plan', dir: trees(projects[key])[1].dir }
            ])
            return `项目 ${key} 的 ${version} 对应 Git 目录 ${actual[0].dir.split('/').pop()}`
          },
          ['M160/project/trees']
        )
      }
    } finally {
      await proof.close()
    }
  }
)
