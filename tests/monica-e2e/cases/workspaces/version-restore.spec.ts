import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import {
  bound,
  directory,
  expandProject,
  expand,
  git,
  notes,
  plan,
  release,
  trees,
  versionTest
} from '../../support/version-projects'

const version = 'v7.1'
const flows = ['plan', 'acceptance']
const branch = (flow: string) => `bw/${version}/${flow}`

for (const mode of ['unique', 'many', 'offline'] as const) {
  const test = versionTest((repo, other) => {
    plan(repo, version)
    for (const flow of flows) {
      git(other, 'commit', '--allow-empty', '-m', flow)
      git(other, 'branch', branch(flow), 'HEAD')
    }
    git(repo, 'remote', 'add', 'source', other)
    if (mode === 'many') {
      git(repo, 'clone', '--bare', other, `${other}-copy.git`)
      git(repo, 'remote', 'add', 'backup', `${other}-copy.git`)
    }
    if (mode === 'offline') {
      git(repo, 'remote', 'add', 'backup', `${other}-absent`)
    }
  })
  const action = '初始化版本工作区'
  const success = mode === 'unique'
  const key = mode === 'many' ? 'stop/many' : 'stop/offline'
  const description = success
    ? '唯一远端已有两个不同的提交'
    : mode === 'many'
      ? '两处远端都有同名分支'
      : '一处有同名分支，另一处不可读'
  test(
    `${{ unique: 'M048-01', many: 'M048-02', offline: 'M048-03' }[mode]} · ${description}`,
    notes(
      'M048',
      success ? { 'restore/plan': action, 'restore/acceptance': action } : { [key]: action },
      '从版本行恢复已有的计划和验收工作区。',
      `本地没有流程分支和远端跟踪记录。${description}。`,
      '仅访问临时 Git 仓库，不核对远端在获取期间改变、部分成功重试或已绑定树改名。'
    ),
    async ({ workbenchPage: page, projects }, info) => {
      const { A, repos } = await directory(page, projects)
      await expandProject(A)
      const { group, title } = release(A, version)
      await expand(title)
      const init = group.getByRole('button', { name: `初始化 ${version} 工作区` })
      const error = page
        .locator('[data-sonner-toast]')
        .filter({ hasText: `版本 ${version} 工作区未全就绪` })
      const repo = projects.A
      const before = trees(repo)
      expect(before).toHaveLength(1)
      expect(await bound(page, repos[0], version)).toEqual([])
      const refs = () =>
        git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads/bw/', 'refs/remotes/')
      expect(refs()).toBe('')
      const heads = flows.map((flow) => git(projects.B, 'rev-parse', branch(flow)))
      expect(new Set([...heads, before[0].head]).size).toBe(3)
      const proof = await evidence(page, info)
      try {
        await proof.check(
          action,
          success
            ? '两棵树各自跟踪对应远端分支，提交与远端一致。'
            : '提示来源问题，不新建工作树和流程分支。',
          success ? group : error,
          async () => {
            await init.click()
            if (!success) {
              await expect(error).toBeVisible({ timeout: 45000 })
              await error.hover()
              await error.locator('summary').click()
              const details = error.locator('details > div')
              await expect(details).toBeVisible()
              await expect(details).toContainText(
                mode === 'many' ? '多个远端存在分支' : '无法核实远端是否存在分支'
              )
              expect(trees(repo)).toEqual(before)
              expect(refs()).toBe('')
              expect(await bound(page, repos[0], version)).toEqual([])
              return `${await details.innerText()}。Git 仍只有主工作树，无新增流程分支。`
            }
            await expect
              .poll(
                async () => (await bound(page, repos[0], version)).map((t) => t.workflow).sort(),
                { timeout: 45000 }
              )
              .toEqual(['acceptance', 'plan'])
            await expect(init).toHaveCount(0)
            const disk = trees(repo)
            expect(disk).toHaveLength(3)
            expect(disk[0]).toEqual(before[0])
            const registry = await bound(page, repos[0], version)
            const results = []
            for (const [i, flow] of flows.entries()) {
              const tree = registry.find((t) => t.workflow === flow)!
              const name = branch(flow)
              expect(disk.find((t) => t.dir === tree.dir)).toEqual({
                dir: tree.dir,
                head: heads[i],
                branch: name
              })
              const upstream = git(tree.dir, 'rev-parse', '--abbrev-ref', '@{upstream}')
              expect(upstream).toBe(`source/${name}`)
              expect(git(tree.dir, 'rev-parse', 'HEAD')).toBe(git(projects.B, 'rev-parse', name))
              results.push(`${upstream} ${heads[i].slice(0, 10)}`)
            }
            return `${results.join('，')}。均已登记，主干为 ${before[0].head.slice(0, 10)}。`
          },
          success ? ['M048/restore/plan', 'M048/restore/acceptance'] : [`M048/${key}`]
        )
      } finally {
        await proof.close()
      }
    }
  )
}
for (const flow of ['plan', 'acceptance'] as const) {
  const test = versionTest((repo) => {
    plan(repo, version)
    git(repo, 'worktree', 'add', '-b', branch(flow), `${repo}-existing`, 'main')
  })
  const action = '补齐另一棵缺失的工作树'
  const label = flow === 'plan' ? '计划' : '验收'
  test(
    `${flow === 'plan' ? 'M048-04' : 'M048-05'} · ${label}分支改名仍复用原树`,
    notes(
      'M048',
      { [`reuse/${flow}`]: action },
      `已绑定的${label}工作树改名后，从版本行初始化。`,
      '已绑定树保留未提交的文件，另一用途尚未准备。',
      '不覆盖异机或多个已绑定候选。'
    ),
    async ({ workbenchPage: page, projects }, info) => {
      const { A, repos } = await directory(page, projects)
      const repo = projects.A
      const row = trees(repo).find((t) => t.branch === branch(flow))!
      const id = await page.evaluate(
        async ({ repo, version, flow }) => {
          const state = window.__store!.getState()
          const tree = state.worktreesByRepo[repo].find((t) => !t.isMainWorktree)!
          const updated = await state.updateWorktreeMeta(
            tree.id,
            {
              workbenchVersionBinding: { schema: 1, version, workflow: flow }
            },
            { executionHostId: tree.hostId ?? 'local' }
          )
          if (!updated.ok) {
            throw new Error(updated.error)
          }
          return tree.id
        },
        { repo: repos[0], version, flow }
      )
      const note = path.join(row.dir, 'draft.txt')
      writeFileSync(note, '保留这份草稿')
      git(row.dir, 'branch', '-m', `renamed-${flow}`)
      await page.evaluate(async (id) => window.__store!.getState().fetchWorktrees(id), repos[0])
      await expect
        .poll(() =>
          page.evaluate((id) => window.__store!.getState().getKnownWorktreeById(id)?.branch, id)
        )
        .toMatch(new RegExp(`renamed-${flow}$`))
      const original = await bound(page, repos[0], version)
      expect(original).toMatchObject([{ id, workflow: flow, dir: row.dir }])
      await expandProject(A)
      const { group, title } = release(A, version)
      await expand(title)
      const init = group.getByRole('button', { name: `初始化 ${version} 工作区` })
      const proof = await evidence(page, info)
      try {
        await proof.check(
          action,
          '只新增缺失用途的树，改名树仍沿用原目录和文件。',
          group,
          async () => {
            await init.click()
            await expect(init).toHaveCount(0, { timeout: 45000 })
            const after = await bound(page, repos[0], version)
            expect(after.map((t) => t.workflow).sort()).toEqual(['acceptance', 'plan'])
            expect(after.find((t) => t.workflow === flow)).toEqual(original[0])
            const disk = trees(repo)
            expect(disk).toHaveLength(3)
            expect(disk.find((t) => t.dir === row.dir)).toEqual({
              ...row,
              branch: `renamed-${flow}`
            })
            expect(git(repo, 'branch', '--list', branch(flow))).toBe('')
            expect(readFileSync(note, 'utf8')).toBe('保留这份草稿')
            return `${label}沿用 ${path.basename(row.dir)}，分支为 ${git(
              row.dir,
              'branch',
              '--show-current'
            )}，草稿内容为 ${readFileSync(note, 'utf8')}`
          },
          [`M048/reuse/${flow}`]
        )
      } finally {
        await proof.close()
      }
    }
  )
}
