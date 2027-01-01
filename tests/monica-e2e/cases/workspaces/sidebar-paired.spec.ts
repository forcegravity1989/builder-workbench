import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { checkDeleteAction } from '../../support/card'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const project = 'shared-manual'
const hostName = '资料协作机'
const filename = 'owner.txt'
const select = '在工作区选项只选一次手册项目'
const narrow = '只看资料协作机'
const restore = '重新选择所有主机'
const localFile = '从本机工作区打开同名文件'
const remoteFile = '从配对工作区打开同名文件'
const online = '悬停资料协作机上的手册草稿工作树'
const disconnect = '断开资料协作机连接，查看原草稿卡片'
const offline = '再次悬停同一张草稿卡片'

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
  'M038-03 · 同仓按主机筛选后分别读回文件，断开协作机后不能快捷删除其草稿工作树',
  {
    tag: '@headful',
    annotation: [
      ...pointNotes(
        'M038',
        { 'scope/workspace': select, 'scope/host': [select, narrow, restore] },
        {
          M200: { 'identity/hosts': [select, localFile, remoteFile] },
          M039: { 'delete/offline': [online, disconnect, offline] }
        }
      ),
      { type: '场景', description: '两端各登记同一临时仓库的独立副本，本机另有一项不相关项目。' },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          '回环全权限配对，协作机共享团队项目并显示外部工作树。两个副本指向同一 Git 远端，均在 main 分支，owner.txt 内容不同。保持默认全部团队。协作机登记前已建手册草稿工作树。'
      },
      {
        type: '范围',
        description:
          '核对项目与主机筛选、同名行打开和主动断开前后的快捷删除入口。未执行删除，未验断网、活动、群目录登记、跨群去重或物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const page = pair.guest.page
    const localMarker = 'LOCAL-MANUAL'
    const remoteMarker = 'REMOTE-MANUAL'
    const local = await register(page, clone(projects.A, localMarker))
    const remotePath = clone(projects.A, remoteMarker)
    const draft = join(dirname(remotePath), 'manual-draft')
    git(remotePath, 'worktree', 'add', '-b', 'manual-draft', draft, 'HEAD')
    const trees = () => git(remotePath, 'worktree', 'list', '--porcelain')
    const before = trees()
    expect(before).toContain('branch refs/heads/manual-draft')
    const remote = await register(pair.host.page, remotePath)
    const visibility = await pair.host.page.evaluate(async (repoId) => {
      await window.api.repos.update({
        repoId,
        updates: { projectVisibility: 'team', externalWorktreeVisibility: 'show' }
      })
      const saved = (await window.api.repos.list()).find((row) => row.id === repoId)
      return [saved?.projectVisibility, saved?.externalWorktreeVisibility]
    }, remote.id)
    expect(visibility).toEqual(['team', 'show'])
    const control = await register(page, projects.B)
    expect(local.name).toBe(project)
    expect(remote.name).toBe(project)
    expect(new Set([local.id, remote.id, control.id]).size).toBe(3)
    await selectMain(pair.host.page, project, null)
    async function findDraft(client: Page, owner: 'local' | `runtime:${string}`) {
      let tree: { id: string; path: string } | undefined
      const readDraft = async () => {
        tree = await client.evaluate(
          async ({ id, owner }) => {
            const store = window.__store!
            await store.getState().fetchWorktrees(id, { executionHostId: owner })
            const target = store
              .getState()
              .worktreesByRepo[id]?.find(
                (w) =>
                  (w.hostId ?? 'local') === owner &&
                  !w.isMainWorktree &&
                  w.branch?.replace(/^refs\/heads\//, '') === 'manual-draft'
              )
            return target && { id: target.id, path: target.path }
          },
          { id: remote.id, owner }
        )
        return tree
      }
      const side = owner === 'local' ? '协作机' : '访客'
      await expect
        .poll(readDraft, { message: `${side} 应发现手册草稿`, timeout: 30000 })
        .toBeTruthy()
      if (!tree) {
        throw new Error(`${side} 未保留手册草稿`)
      }
      expect(relative(draft, tree.path)).toBe('')
      return tree.id
    }
    await findDraft(pair.host.page, 'local')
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
      const draftId = await findDraft(page, `runtime:${encodeURIComponent(environment)}`)
      const localTree = await selectMain(page, project, null)
      const otherTree = await selectMain(page, control.name, null)
      expect(new Set([localTree, remoteTree, otherTree, draftId]).size).toBe(4)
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
        await expect(card(draftId)).toBeInViewport()
        await expect(rows).toHaveCount(single ? 2 : 3)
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
          '两个同名仓只有一个选项，选中数为一，保留两端主树和协作机草稿，排除无关项目。',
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
          '只保留资料协作机上的手册主树和草稿。',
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
        const row = card(draftId)
        const hostMark = row.locator('[data-runtime-host-mark]')
        const transport = () =>
          page.evaluate(async (id) => {
            const snapshots = await window.api.runtimeEnvironments.getStatusSnapshots()
            return snapshots.find((s) => s.environmentId === id)?.transport
          }, environment)
        const condition = ['M039/delete/offline']
        await proof.check(
          online,
          '在线时草稿卡片的快捷删除可用。',
          row,
          async () => {
            await expect.poll(transport).toBe('ready')
            await expect(row).toBeInViewport()
            await expect(hostMark).toBeVisible()
            await expect(hostMark).toHaveAttribute('data-runtime-host-mark', 'connected')
            return checkDeleteAction(row, true)
          },
          condition
        )
        await proof.check(
          disconnect,
          '连接已断开，原草稿卡片仍显示并标记离线，配对授权保留。',
          row,
          async () => {
            await card(localTree).hover()
            await page.evaluate(async (selector) => {
              await window.api.runtimeEnvironments.disconnect({ selector })
            }, environment)
            await expect.poll(transport).toBe('disconnected')
            await expect(hostMark).toBeVisible()
            await expect(hostMark).toHaveAttribute('data-runtime-host-mark', 'disconnected')
            expect(await grants()).toEqual(original)
            return '资料协作机连接已断开，授权未变，原草稿卡片的主机图标已切换为断开状态。'
          },
          condition
        )
        await proof.check(
          offline,
          '原卡片仍显示休眠，没有快捷删除，协作机两棵工作树保持原样。',
          row,
          async () => {
            const result = await checkDeleteAction(row, false)
            expect(await transport()).toBe('disconnected')
            expect(trees()).toBe(before)
            return `${result}连接仍断开，协作机 Git 工作树列表未变。`
          },
          condition
        )
      } finally {
        await proof.close()
      }
    } finally {
      await connection.revoke()
    }
  }
)
