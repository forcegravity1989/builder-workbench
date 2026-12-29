import path from 'node:path'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const initial = '恢复只读后打开工作区选项里的项目列表'
const changed = '持有人把 B 改为个人，访客刷新后重新打开项目列表'
const all = ['project-A', 'project-B', 'project-C', 'project-D', 'project-E']
const reply = z.object({
  repos: z.array(z.object({ id: z.string(), displayName: z.string() })),
  repoIconIds: z.record(z.string(), z.string().min(1))
})

test.use({ trace: 'off' })
test(
  'M194-01 · 只读访客只能选团队项目，B 改为个人后列表和图标一起移除',
  {
    annotation: [
      ...pointNotes('M194', {
        'list/personal': initial,
        'list/unset': initial,
        'icons/initial': initial,
        'list/changed': [initial, changed],
        'icons/changed': [initial, changed]
      }),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'C、E 是各含两仓的父目录。隔离主机有五个图标各异的项目，A、B、E 为团队，C 为个人，D 未设类型。访客没有本机项目。'
      },
      {
        type: '场景',
        description:
          '先以完全访问核对五个项目及图标，切回只读，查看项目选项。持有人将 B 改为个人后再查一次。'
      },
      {
        type: '范围',
        description:
          '查本机配对的项目列表响应、图标索引与可选项目。不打开墙卡或通用区，不验发布、真实版本、双机、群目录移除、实际图像下载或文件权限。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const root = path.dirname(projects.A)
    const folders = [all[2], all[4]].map((groupName) => {
      const parentPath = path.join(root, groupName)
      const projectPaths = ['ui', 'core'].map((part) => path.join(parentPath, part))
      return { groupName, parentPath, projectPaths }
    })
    for (const folder of [path.join(root, all[3]), ...folders.flatMap((s) => s.projectPaths)]) {
      git(root, 'init', '--initial-branch=main', folder)
      git(folder, 'commit', '--allow-empty', '-m', 'Seed temporary repository')
    }
    for (const { parentPath, projectPaths, groupName } of folders) {
      const imported = await pair.host.page.evaluate(
        (args) =>
          window.__store!.getState().importNestedRepos({
            ...args,
            mode: 'project',
            runtimeEnvironmentId: null
          }),
        { parentPath, projectPaths, groupName }
      )
      expect(imported).toMatchObject({ importedCount: 1, failedCount: 0 })
    }
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const page = pair.guest.page
      const host = pair.host.page
      const { environmentId } = first.target
      const row = list.getByLabel(first.name, { exact: true })
      const ids = await host.evaluate(
        async (paths) => {
          const api = window.api.repos
          const existing = await api.list()
          const a = existing.find((r) => r.displayName === 'project-A')
          if (a?.displayName !== 'project-A') {
            throw new Error('主机缺少团队项目 A')
          }
          const ids = [a.id]
          for (const path of paths) {
            const folder = existing.find(
              (r) =>
                r.kind === 'folder' && r.path.replaceAll('\\', '/') === path.replaceAll('\\', '/')
            )
            if (ids.length === 2 || ids.length === 4) {
              if (!folder) {
                throw new Error('主机缺少已导入的多仓父目录')
              }
              ids.push(folder.id)
              continue
            }
            const result = await api.add({ path })
            if ('error' in result) {
              throw new Error('未能登记对照项目')
            }
            ids.push(result.repo.id)
          }
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 16
          const ctx = canvas.getContext('2d')!
          for (const [index, repoId] of ids.entries()) {
            ctx.fillStyle = ['red', 'blue', 'green', 'orange', 'purple'][index]
            ctx.fillRect(0, 0, 16, 16)
            await api.update({
              repoId,
              updates: {
                ...(index === 3
                  ? {}
                  : { projectVisibility: index === 2 ? ('personal' as const) : ('team' as const) }),
                repoIcon: { type: 'image', source: 'upload', src: canvas.toDataURL() }
              }
            })
          }
          return ids
        },
        all.slice(1).map((name) => path.join(root, name))
      )
      const visibility = () =>
        host.evaluate(async (ids) => {
          const repos = await window.api.repos.list()
          return ids.map((id) => {
            const repo = repos.find((r) => r.id === id)
            if (repo?.repoIcon?.type !== 'image') {
              throw new Error('主机原项目或图标遗漏')
            }
            return repo.projectVisibility ?? null
          })
        }, ids)
      await expect.poll(visibility).toEqual(['team', 'team', 'personal', null, 'team'])
      const read = async () =>
        reply.parse(await callEnvironment(page, environmentId, 'repo.list', {}))
      await checkMode(pair, first, 'team-read')
      const firstRead = await read()
      expect(firstRead.repos.map((r) => r.displayName).sort()).toEqual([all[0], all[1], all[4]])
      await row.getByText(/^(完全访问|Full access)$/i).click()
      await checkMode(pair, first, 'full')
      const control = await read()
      const expected = (indices: number[]) =>
        indices.map((i) => ({ id: ids[i], displayName: all[i] }))
      const sorted = (rows: typeof control.repos) =>
        rows.sort((a, b) => a.displayName.localeCompare(b.displayName))
      expect(sorted(control.repos)).toEqual(expected([0, 1, 2, 3, 4]))
      const keys = ids.map((id) => `local|${id}`)
      expect(Object.keys(control.repoIconIds).sort()).toEqual([...keys].sort())
      expect(new Set(Object.values(control.repoIconIds)).size).toBe(5)
      expect(firstRead.repoIconIds).toEqual(
        Object.fromEntries([0, 1, 4].map((i) => [keys[i], control.repoIconIds[keys[i]]]))
      )
      await row.getByText(/^(只读|Read-only)$/i).click()
      await checkMode(pair, first, 'team-read')
      const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
      const popup = page
        .getByRole('menu')
        .filter({ has: page.getByRole('button', { name: /^(清除|Clear)$/i }) })
      async function inspect(indices: number[]) {
        await checkMode(pair, first, 'team-read')
        const actual = await read()
        expect(sorted(actual.repos)).toEqual(expected(indices))
        expect(actual.repoIconIds).toEqual(
          Object.fromEntries(indices.map((i) => [keys[i], control.repoIconIds[keys[i]]]))
        )
        await page.evaluate(async (runtimeEnvironmentId) => {
          await window.__store!.getState().fetchRepos({ runtimeEnvironmentId, throwOnError: true })
        }, environmentId)
        await expect
          .poll(
            () =>
              page.evaluate((id) => {
                const owner = `runtime:${encodeURIComponent(id)}`
                return window
                  .__store!.getState()
                  .repos.filter((repo) => repo.executionHostId === owner)
                  .map((repo) => repo.id)
                  .sort()
              }, environmentId),
            { message: '等待访客载入当前主机的只读项目清单', timeout: 20000 }
          )
          .toEqual(indices.map((i) => ids[i]).sort())
        await page.getByRole('button', { name: /^(工作区选项|Workspace options)/i }).click()
        await menu
          .getByRole('menuitem')
          .filter({ has: page.getByText(/^(项目|Projects)$/i) })
          .focus()
        await page.keyboard.press('ArrowRight')
        await expect(popup).toBeVisible()
        for (const i of indices) {
          await expect(popup.getByText(all[i], { exact: true })).toBeVisible()
        }
        for (const [i, name] of all.entries()) {
          if (!indices.includes(i)) {
            await expect(popup.getByText(name, { exact: true })).toHaveCount(0)
          }
        }
        return `只读响应和选项均为 ${actual.repos.map((r) => r.displayName).join('、')}，图标索引 ${Object.keys(actual.repoIconIds).length} 个，与完全访问时相应值一致。`
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          initial,
          '只列出 A、B、E，图标索引不含 C 和 D。',
          popup,
          () => inspect([0, 1, 4]),
          [
            'M194/list/personal',
            'M194/list/unset',
            'M194/icons/initial',
            'M194/list/changed',
            'M194/icons/changed'
          ]
        )
        await proof.check(
          changed,
          '只剩 A、E 及原有两个图标。主机仍有五个项目，连接仍为只读。',
          popup,
          async () => {
            await page.keyboard.press('Escape')
            await expect(popup).toBeHidden()
            if (await menu.isVisible()) {
              await page.keyboard.press('Escape')
            }
            await expect(menu).toBeHidden()
            await host.evaluate(async (repoId) => {
              await window.api.repos.update({ repoId, updates: { projectVisibility: 'personal' } })
            }, ids[1])
            await expect.poll(visibility).toEqual(['team', 'personal', 'personal', null, 'team'])
            return inspect([0, 4])
          },
          ['M194/list/changed', 'M194/icons/changed']
        )
      } finally {
        await proof.close()
      }
    })
  }
)
