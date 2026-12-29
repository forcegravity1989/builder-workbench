import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { selectMain } from '../../support/paired-worktree'

const names = ['clean.txt', 'draft.txt', 'other.txt']
const draft = 'UNSAVED-ON-GUEST'
const sync = '主人打开三份本地文件，访客逐一查看对应标签和原文'
const edit = '访客改写第二份文件，保持未保存'
const restart = '重启访客后回到同一主机的工作区'
const clean = '主人关闭第一份未修改的文件'
const protect = '主人关闭第二份文件，访客查看草稿'
const reverse = '访客关闭第三份文件，主人核对标签'

function editor(page: Page, tree: string, environment: string | null) {
  const read = () =>
    page.evaluate(
      ({ tree, environment, names }) => {
        const s = window.__store!.getState()
        const files = s.openFiles.filter(
          (f) => f.worktreeId === tree && names.includes(f.relativePath)
        )
        const tabs = (s.unifiedTabsByWorktree[tree] ?? []).filter(
          (t) => t.contentType === 'editor' && files.some((f) => f.id === t.entityId)
        )
        return {
          files: files
            .map((f) => ({
              name: f.relativePath,
              mirrored:
                f.mirroredFromRuntimeSession === true && f.runtimeEnvironmentId === environment,
              sameOwner: (f.runtimeEnvironmentId ?? null) === environment,
              dirty: f.isDirty,
              draft: s.editorDrafts[f.id] ?? null
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          tabs: tabs.map((tab) => ({
            name: files.find((f) => f.id === tab.entityId)!.relativePath,
            id: tab.id
          }))
        }
      },
      { tree, environment, names }
    )
  const tab = (id: string) =>
    page
      .locator('div[data-active][data-pinned]:visible')
      .and(page.locator(`[data-tab-id=${JSON.stringify(id)}]`))
  const verify = async (expected: string[], edited = false) => {
    await expect
      .poll(
        async () => {
          const { files, tabs } = await read()
          return {
            files: files.map(({ name, mirrored, dirty, sameOwner }) => ({
              name,
              mirrored,
              dirty,
              sameOwner
            })),
            tabs: tabs.map((t) => t.name).sort()
          }
        },
        { timeout: 30000 }
      )
      .toEqual({
        files: expected.map((name) => ({
          name,
          mirrored: !!environment,
          sameOwner: true,
          dirty: edited && name === names[1]
        })),
        tabs: expected
      })
    const result = await read()
    for (const item of result.tabs) {
      await expect(tab(item.id)).toContainText(item.name)
      await expect(tab(item.id)).toBeVisible()
    }
    if (edited) {
      expect(result.files.find((f) => f.name === names[1])?.draft).toBe(draft)
    }
    return result.tabs.map((item) => item.name).join('、')
  }
  const target = async (name: string) => {
    const row = (await read()).tabs.find((item) => item.name === name)
    if (!row) {
      throw new Error(`未找到文件标签 ${name}`)
    }
    const match = tab(row.id)
    await expect(match).toHaveCount(1)
    await expect(match).toContainText(name)
    return match
  }
  const lines = page.locator('.monaco-editor:visible .view-lines')
  return { verify, target, lines }
}

test.use({ trace: 'off' })
test(
  'M115-01 · 访客重启后文件不重复，主人关页只移除干净镜像，访客草稿保留',
  {
    annotation: [
      ...pointNotes('M115', {
        'mirror/local': sync,
        'mirror/echo': [edit, restart],
        'mirror/clean': [restart, clean],
        'mirror/draft': [edit, restart, protect],
        'mirror/reverse': [protect, reverse]
      }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description:
          '主人打开三份文本，访客修改一份并重启。两端依次关闭文件，核对另一端标签和草稿。'
      },
      {
        type: '前提',
        description: 'Windows 隔离桌面仅通过回环配对，访客完全访问。临时 Git 仓内三份文件内容不同。'
      },
      {
        type: '范围',
        description:
          '核对单主机、单工作区的双向关闭和重启去重。未验物理双机、多主机同名标签、不完整恢复快照或访客自建文件发布。'
      }
    ]
  },
  async ({ pair: { host, guest }, projects }, info) => {
    const repo = projects.A
    for (const name of names) {
      writeFileSync(join(repo, name), `ORIGINAL-${name}`, { flag: 'wx' })
    }
    const disk = () => names.map((name) => readFileSync(join(repo, name), 'utf8'))
    const original = disk()
    const repoName = await host.page.evaluate(async (path) => {
      const result = await window.api.repos.add({ path })
      if ('error' in result) {
        throw new Error('无法登记测试项目')
      }
      return result.repo.displayName
    }, repo)
    const hostTree = await selectMain(host.page, repoName, null)
    const source = editor(host.page, hostTree, null)
    const pairing = await fullDesktopPair({ host, guest }, '文件同步主机')
    const connect = async (reusedProfile: boolean) => {
      const environment = await pairing.connect(reusedProfile)
      const tree = await selectMain(guest.page, repoName, environment)
      expect(tree).toBe(hostTree)
      return { tree, environment }
    }
    try {
      const first = await connect(false)
      for (const name of names) {
        await host.page.evaluate(
          ({ name, path, tree }) => {
            window.__store!.getState().openFile({
              filePath: path,
              relativePath: name,
              worktreeId: tree,
              language: 'plaintext',
              mode: 'edit'
            })
          },
          { name, path: join(repo, name), tree: hostTree }
        )
        await expect(source.lines).toContainText(`ORIGINAL-${name}`)
      }
      await source.verify(names)
      const before = editor(guest.page, first.tree, first.environment)
      const proof = await evidence(guest.page, info)
      try {
        await proof.check(
          sync,
          '主人的三份本地文件各同步一个标签，访客逐一打开时看到对应原文。',
          before.lines,
          async () => {
            await source.verify(names)
            await before.verify(names)
            for (const [i, name] of names.entries()) {
              await (await before.target(name)).click()
              await expect(before.lines).toHaveText(original[i])
            }
            expect(disk()).toEqual(original)
            return `访客逐一核对了 ${original.join('、')}，两端各有三个标签，主机磁盘未变。`
          },
          ['M115/mirror/local']
        )
        await proof.check(
          edit,
          '两端各有三个标签，访客草稿与磁盘原文不同。',
          before.lines,
          async () => {
            await before.verify(names)
            await (await before.target(names[1])).click()
            await expect(before.lines).toContainText(original[1])
            await before.lines.click()
            await guest.page.keyboard.press('Control+a')
            await guest.page.keyboard.insertText(draft)
            await expect(before.lines).toContainText(draft)
            const list = await before.verify(names, true)
            await source.verify(names)
            expect(disk()).toEqual(original)
            return `${list}。访客未保存的内容为 ${draft}，磁盘原文未变。`
          },
          ['M115/mirror/echo', 'M115/mirror/draft']
        )
      } finally {
        await proof.close()
      }
      const previous = guest.pid
      await guest.restart()
      const next = await evidence(guest.page, info)
      const mirror = editor(guest.page, first.tree, first.environment)
      try {
        await next.check(
          restart,
          '原主机和新访客进程各有三个不同文件，草稿未落盘。',
          mirror.lines,
          async () => {
            expect(await connect(true)).toEqual(first)
            expect(guest.pid).not.toBe(previous)
            const list = await mirror.verify(names, true)
            await source.verify(names)
            await (await mirror.target(names[1])).click()
            await expect(mirror.lines).toContainText(draft)
            expect(disk()).toEqual(original)
            return `新进程恢复 ${list}，第二份仍有未保存的文字。`
          },
          ['M115/mirror/echo', 'M115/mirror/clean', 'M115/mirror/draft']
        )
        await next.check(
          clean,
          '两端都移除第一份，第二份仍有未保存的草稿，第三份保留。',
          guest.page.locator('body'),
          async () => {
            await (await source.target(names[0])).click({ button: 'middle' })
            await source.verify(names.slice(1))
            const list = await mirror.verify(names.slice(1), true)
            expect(disk()).toEqual(original)
            return `访客剩下 ${list}，草稿未变。`
          },
          ['M115/mirror/clean']
        )
        await next.check(
          protect,
          '主人只剩第三份，访客仍能看到第二份未保存的文字。',
          mirror.lines,
          async () => {
            await (await source.target(names[1])).click({ button: 'middle' })
            await source.verify(names.slice(2))
            await mirror.verify(names.slice(1), true)
            await (await mirror.target(names[1])).click()
            await expect(mirror.lines).toContainText(draft)
            expect(disk()).toEqual(original)
            return `主人仅有 other.txt，访客 draft.txt 仍显示 ${draft}。`
          },
          ['M115/mirror/draft', 'M115/mirror/reverse']
        )
        await next.check(
          reverse,
          '主人已没有这三份标签，访客仅保留第二份未保存的草稿。',
          mirror.lines,
          async () => {
            await (await mirror.target(names[2])).click({ button: 'middle' })
            await source.verify([])
            await mirror.verify([names[1]], true)
            await expect(mirror.lines).toContainText(draft)
            expect(disk()).toEqual(original)
            return '原端三份文件均已关闭，访客只保留 draft.txt，磁盘内容未变。'
          },
          ['M115/mirror/reverse']
        )
      } finally {
        await next.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
