import type { Locator } from '@playwright/test'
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
  versionFailure,
  versionTest
} from '../../support/version-projects'

const version = 'v7.1'
const flows = ['plan', 'acceptance']
const branch = (flow: string) => `bw/${version}/${flow}`

async function checkEntry(
  proof: Awaited<ReturnType<typeof evidence>>,
  project: Locator,
  group: Locator,
  init: Locator
) {
  await proof.check(
    '展开版本目录，查看 v7.1',
    '版本行可以点击「初始化 v7.1 工作区」。',
    group,
    async () => {
      try {
        await expect(init).toBeVisible({ timeout: 30000 })
        await expect(init).toBeEnabled()
      } catch {
        throw await versionFailure(project, '未找到可用的初始化按钮，尚未执行初始化。')
      }
      return 'v7.1 版本行已展开，初始化按钮可用。'
    }
  )
}

for (const mode of ['unique', 'many', 'offline', 'partial'] as const) {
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
    if (mode === 'partial') {
      git(
        repo,
        'clone',
        '--bare',
        '--single-branch',
        '--branch',
        branch('acceptance'),
        other,
        `${other}-copy.git`
      )
      git(repo, 'remote', 'add', 'backup', `${other}-copy.git`)
    }
    if (mode === 'offline') {
      git(repo, 'remote', 'add', 'backup', `${other}-absent`)
    }
  })
  const action = '初始化版本工作区'
  const partial = mode === 'partial'
  const retry = '消除验收分支歧义，重试初始化'
  const success = mode === 'unique' || partial
  const key = mode === 'many' ? 'stop/many' : 'stop/offline'
  const result = partial
    ? '保留已恢复的计划树，重试补齐验收树'
    : success
      ? '从唯一远端恢复计划和验收工作区，分别使用对应的远端提交'
      : mode === 'many'
        ? '提示多个远端有同名分支，不创建工作树'
        : '提示无法核实另一远端的分支，不创建工作树'
  const description = partial
    ? '只有验收分支在两个远端同名，计划分支只在 source'
    : success
      ? '唯一的远端仓库中，计划和验收分支分别指向不同的提交'
      : mode === 'many'
        ? '两个远端仓库都有同名的计划和验收分支'
        : '一个远端仓库有计划和验收分支，另一个无法访问'
  test(
    `${{ unique: 'M048-01', many: 'M048-02', offline: 'M048-03', partial: 'M048-06' }[mode]} · 初始化版本工作区，${result}`,
    notes(
      'M048',
      partial
        ? { 'stop/partial': [action, retry] }
        : success
          ? { 'restore/plan': action, 'restore/acceptance': action }
          : { [key]: action },
      '展开 v7.1，点击「初始化 v7.1 工作区」，检查计划和验收分支的来源。',
      `本地没有计划或验收分支，也没有远端跟踪记录。${description}。`,
      partial
        ? '仅用临时本地仓库模拟两个远端，在两次初始化之间消除歧义。'
        : '仅访问临时 Git 仓库，不核对远端在获取期间改变、部分成功重试或已绑定树改名。'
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
        await checkEntry(proof, A, group, init)
        const kept: { saved?: { id: string; dir: string } } = {}
        if (partial) {
          const backup = `${projects.B}-copy.git`
          const acceptance = branch('acceptance')
          const marker = 'keep-plan.txt'
          expect(git(backup, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).toBe(
            acceptance
          )
          await proof.check(
            action,
            '提示验收分支有多个来源。只有计划树就绪，仍可重试。',
            error,
            async () => {
              await init.click()
              await expect(error).toBeVisible({ timeout: 45000 })
              await error.hover()
              await error.locator('summary').click()
              await expect(error.locator('details > div')).toContainText(
                `多个远端存在分支 ${acceptance}`
              )
              await expect(init).toBeEnabled()
              const rows = await bound(page, repos[0], version)
              expect(rows.map((t) => t.workflow)).toEqual(['plan'])
              const [{ id, dir }] = rows
              expect(trees(repo)).toEqual([
                before[0],
                { dir, head: heads[0], branch: branch('plan') }
              ])
              expect(git(dir, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(
                `source/${branch('plan')}`
              )
              expect(git(repo, 'branch', '--list', acceptance)).toBe('')
              kept.saved = { id, dir }
              return '验收分支来源冲突。计划树已登记且跟踪 source，未建验收分支。'
            },
            ['M048/stop/partial']
          )
          if (!kept.saved) {
            throw new Error('计划工作区未登记')
          }
          writeFileSync(path.join(kept.saved.dir, marker), 'preserve')
          git(backup, 'branch', '-m', acceptance, 'archived-acceptance')
          expect(git(repo, 'ls-remote', '--heads', 'backup', acceptance)).toBe('')
        }
        await proof.check(
          partial ? retry : action,
          partial
            ? '保留原计划树、登记及未提交文件，只补齐验收树，两者都跟踪 source。'
            : success
              ? '计划和验收工作区都登记在 v7.1 下，各自跟踪对应的远端分支，提交与远端一致。'
              : mode === 'many'
                ? '展开提示可见多个远端有同名分支，本地没有新增计划或验收分支、远端跟踪记录或工作树。'
                : '展开提示可见无法核实远端是否有该分支，本地没有新增计划或验收分支、远端跟踪记录或工作树。',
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
              return `${await details.innerText()}。Git 仍只有主工作树，没有新增计划或验收分支。`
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
            const { saved } = kept
            if (saved) {
              expect(registry.find((t) => t.workflow === 'plan')).toMatchObject(saved)
              expect(readFileSync(path.join(saved.dir, 'keep-plan.txt'), 'utf8')).toBe('preserve')
            }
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
          partial
            ? ['M048/stop/partial']
            : success
              ? ['M048/restore/plan', 'M048/restore/acceptance']
              : [`M048/${key}`]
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
    `${flow === 'plan' ? 'M048-04' : 'M048-05'} · ${label}分支改名后初始化版本工作区，原目录和草稿都保留`,
    notes(
      'M048',
      { [`reuse/${flow}`]: action },
      `给${label}分支改名，再从 v7.1 初始化工作区，检查原来的草稿。`,
      `v7.1 的${label}工作区有一份未提交的草稿，${flow === 'plan' ? '验收' : '计划'}工作区还没有创建。`,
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
        await checkEntry(proof, A, group, init)
        await proof.check(
          action,
          `只新增${flow === 'plan' ? '验收' : '计划'}工作区，${label}工作区保留原目录、改后的分支名和草稿内容。`,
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
            return `${label}工作区沿用 ${path.basename(row.dir)}，分支为 ${git(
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
