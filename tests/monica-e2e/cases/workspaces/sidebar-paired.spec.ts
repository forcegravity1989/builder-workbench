import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const project = 'shared-manual'
const hostName = '资料协作机'
const filename = 'owner.txt'
const select = '在工作区选项只选一次手册项目'
const narrow = '只看资料协作机'
const restore = '重新选择所有主机'
const localFile = '从本机工作区打开同名文件'
const remoteFile = '从配对工作区打开同名文件'

function clone(source: string, marker: string) {
  const dir = join(dirname(source), marker, project)
  mkdirSync(dirname(dir))
  execFileSync('git', ['clone', '--no-hardlinks', source, dir], {
    windowsHide: true,
    stdio: 'pipe'
  })
  // A local clone path has no cross-host identity. Give both copies the same Git remote.
  execFileSync(
    'git',
    ['remote', 'set-url', 'origin', 'http://127.0.0.1:1/team/shared-manual.git'],
    {
      cwd: dir,
      windowsHide: true,
      stdio: 'pipe'
    }
  )
  writeFileSync(join(dir, filename), marker, { flag: 'wx' })
  writeFileSync(join(dir, `${marker}.txt`), '', { flag: 'wx' })
  return dir
}

async function register(page: Page, path: string) {
  return page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error('无法接入隔离仓库')
    }
    return { id: result.repo.id, name: result.repo.displayName }
  }, path)
}

test.use({ trace: 'off' })
test(
  'M038-03 · 同仓只选一次，按主机缩小再恢复范围，从两行分别读回各自文件',
  {
    annotation: [
      ...pointNotes(
        'M038',
        { 'scope/workspace': select, 'scope/host': [select, narrow, restore] },
        { M200: { 'identity/hosts': [select, localFile, remoteFile] } }
      ),
      { type: '场景', description: '两端各登记同一临时仓库的独立副本，本机另有一项不相关项目。' },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          '回环全权限配对，配对主机共享团队项目。两个副本指向同一 Git 远端，均在 main 分支，owner.txt 内容不同。保持默认全部团队。'
      },
      {
        type: '范围',
        description:
          '只验工作区项目及主机筛选和同名行打开。未验活动、群目录登记、跨群去重或物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    const localMarker = 'LOCAL-MANUAL'
    const remoteMarker = 'REMOTE-MANUAL'
    const local = await register(page, clone(projects.A, localMarker))
    const remote = await register(pair.host.page, clone(projects.A, remoteMarker))
    const visibility = await pair.host.page.evaluate(async (repoId) => {
      await window.api.repos.update({ repoId, updates: { projectVisibility: 'team' } })
      return (await window.api.repos.list()).find((row) => row.id === repoId)?.projectVisibility
    }, remote.id)
    expect(visibility).toBe('team')
    const control = await register(page, projects.B)
    expect(local.name).toBe(project)
    expect(remote.name).toBe(project)
    expect(new Set([local.id, remote.id, control.id]).size).toBe(3)
    await selectMain(pair.host.page, project, null)
    const connection = await fullDesktopPair(pair, hostName)
    try {
      const environment = await connection.connect(false)
      const grants = () =>
        pair.host.page.evaluate(async () =>
          (await window.api.mobile.listRuntimeAccessGrants()).grants.map(
            ({ deviceId, accessMode }) => ({
              deviceId,
              accessMode
            })
          )
        )
      const original = await grants()
      expect(original.map((grant) => grant.accessMode)).toEqual(['full'])
      const remoteTree = await selectMain(page, project, environment)
      const localTree = await selectMain(page, project, null)
      const otherTree = await selectMain(page, control.name, null)
      expect(new Set([localTree, remoteTree, otherTree]).size).toBe(3)
      const branches = await page.evaluate(
        (ids) => {
          const state = window.__store!.getState()
          state.setGroupBy('repo')
          state.setVisibleWorkspaceHostIds(null)
          return ids.map((id) =>
            Object.values(state.worktreesByRepo)
              .flat()
              .find((w) => w.id === id)
              ?.branch?.replace(/^refs\/heads\//, '')
          )
        },
        [localTree, remoteTree]
      )
      expect(branches).toEqual(['main', 'main'])
      const sidebar = page.locator('[data-worktree-sidebar-container]')
      const rows = sidebar.locator('[role=option][data-worktree-id]')
      const card = (id: string) =>
        rows.and(page.locator(`[data-worktree-id=${JSON.stringify(id)}]`))
      const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
      const open = async (label: RegExp) => {
        await page.getByRole('button', { name: /^(工作区选项|Workspace options)/i }).click()
        await menu
          .getByRole('menuitem')
          .filter({ has: page.getByText(label) })
          .focus()
        await page.keyboard.press('ArrowRight')
      }
      const close = async () => {
        await page.keyboard.press('Escape')
        if (await menu.isVisible()) {
          await page.keyboard.press('Escape')
        }
        await expect(menu).toBeHidden()
      }
      const observe = async (single: boolean) => {
        await expect
          .poll(() =>
            page.evaluate(() => {
              const s = window.__store!.getState()
              return { projects: [...s.filterRepoIds].sort(), hosts: s.visibleWorkspaceHostIds }
            })
          )
          .toEqual({
            projects: [local.id, remote.id].sort(),
            hosts: single ? [`runtime:${encodeURIComponent(environment)}`] : null
          })
        await expect(card(remoteTree)).toBeVisible()
        await expect(card(localTree)).toHaveCount(single ? 0 : 1)
        if (!single) {
          await expect(card(localTree)).toBeVisible()
        }
        await expect(card(otherTree)).toHaveCount(0)
        await expect(rows).toHaveCount(single ? 1 : 2)
        expect(await grants()).toEqual(original)
        return `配对授权仍为原设备完全访问。项目筛选保留两个登记来源，工作区显示 ${await rows.count()} 行，含资料协作机，不含对照项目。`
      }
      const changeHost = async (single: boolean) => {
        await open(/^(主机|Hosts)$/i)
        const checkbox = page.getByRole('menuitemcheckbox').filter({
          has: page.getByText(single ? hostName : /^(所有主机|All hosts)$/i, { exact: true })
        })
        await checkbox.click()
        await expect(checkbox).toBeChecked()
        await close()
        return observe(single)
      }
      const lines = page.locator('.monaco-editor:visible .view-lines')
      const read = async (tree: string, marker: string, owner: string | null) => {
        await card(tree).click()
        await expect(card(tree)).toHaveAttribute('aria-current', 'page')
        await openFileExplorer(page)
        // Wait for this host's listing before clicking a filename shared by both checkouts.
        const entry = (name: string) =>
          page
            .locator('[data-orca-explorer-shell]:visible [data-file-explorer-row]')
            .filter({ has: page.getByText(name, { exact: true }) })
        await expect(entry(`${marker}.txt`)).toBeVisible()
        await entry(filename).click()
        await expect(lines).toContainText(marker)
        await expect(lines).not.toContainText(owner ? localMarker : remoteMarker)
        await expect
          .poll(() =>
            page.evaluate(
              ({ tree, filename }) => {
                const state = window.__store!.getState()
                const opened = state.openFiles.filter(
                  (f) => f.worktreeId === tree && f.relativePath === filename
                )
                return {
                  current: state.activeWorktreeId,
                  owners: opened.map((f) => f.runtimeEnvironmentId ?? null)
                }
              },
              { tree, filename }
            )
          )
          .toEqual({ current: tree, owners: [owner] })
        return `${owner ? hostName : '本机'} main · ${filename} 显示 ${marker}。`
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          select,
          '两个同名仓只有一个选项，选中数为一，保留两个工作区，排除无关项目。',
          sidebar,
          async () => {
            for (const id of [localTree, remoteTree, otherTree]) {
              await expect(card(id)).toBeVisible()
            }
            const title = (id: string) => card(id).locator('[data-worktree-title-inline-rename]')
            await expect(title(localTree)).toHaveText(/\S/)
            await expect(title(remoteTree)).toHaveText((await title(localTree).innerText()).trim())
            await open(/^(项目|Projects)$/i)
            const popup = page
              .getByRole('menu')
              .filter({ has: page.getByRole('button', { name: /^(清除|Clear)$/i }) })
            const entry = popup.getByText(project, { exact: true })
            await expect(entry).toHaveCount(1)
            await expect(popup.getByText(control.name, { exact: true })).toBeVisible()
            await entry.click()
            await expect(popup.getByText('· 1', { exact: true })).toBeVisible()
            await close()
            return observe(false)
          },
          ['M038/scope/workspace', 'M038/scope/host', 'M200/identity/hosts']
        )
        await proof.check(
          narrow,
          '只保留资料协作机上的手册工作区。',
          sidebar,
          () => changeHost(true),
          ['M038/scope/host']
        )
        await proof.check(
          restore,
          '恢复两台主机的手册工作区，仍不显示对照项目，原设备授权不变。',
          sidebar,
          () => changeHost(false),
          ['M038/scope/host']
        )
        await proof.check(
          localFile,
          '显示本机副本的 LOCAL-MANUAL。',
          lines,
          () => read(localTree, localMarker, null),
          ['M200/identity/hosts']
        )
        await proof.check(
          remoteFile,
          '显示远端副本的 REMOTE-MANUAL。',
          lines,
          () => read(remoteTree, remoteMarker, environment),
          ['M200/identity/hosts']
        )
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)
