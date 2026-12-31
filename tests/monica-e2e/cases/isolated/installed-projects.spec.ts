import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { test, expect } from '@playwright/test'
import { install, inspectWindows, photo, type Setup } from '../../support/installed-runtime'
import { pointNotes } from '../../support/point-notes'

function git(dir: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-C',
      dir,
      '-c',
      'user.name=Monica Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      '-c',
      `core.hooksPath=${join(dir, '.no-hooks')}`,
      ...args
    ],
    { windowsHide: true, encoding: 'utf8' }
  ).trim()
}

function projects(root: string) {
  const notes = join(root, 'aa-notes')
  const multiple = join(root, 'zz-projects')
  mkdirSync(notes)
  mkdirSync(multiple)
  writeFileSync(join(notes, 'draft.md'), 'unsaved draft', { flag: 'wx' })
  writeFileSync(join(multiple, 'locked.txt'), 'lock marker', { flag: 'wx' })
  const repos = ['alpha', 'beta'].map((name) => {
    const repo = join(multiple, name)
    const work = join(multiple, `${name}-topic`)
    git(multiple, 'init', '--initial-branch=main', repo)
    writeFileSync(join(repo, 'readme.txt'), name, { flag: 'wx' })
    git(repo, 'add', 'readme.txt')
    git(repo, 'commit', '-m', name)
    git(repo, 'worktree', 'add', '-b', 'topic', work, 'HEAD')
    writeFileSync(join(work, 'pending.txt'), `untracked ${name}`, { flag: 'wx' })
    return { repo, work }
  })
  return () => {
    const state = repos.map(({ repo, work }) => {
      const head = git(repo, 'rev-parse', 'HEAD')
      expect(git(work, 'rev-parse', 'HEAD')).toBe(head)
      expect(relative(repo, git(repo, 'rev-parse', '--show-toplevel'))).toBe('')
      expect(relative(work, git(work, 'rev-parse', '--show-toplevel'))).toBe('')
      const trees = git(repo, 'worktree', 'list', '--porcelain')
      expect(trees.match(/^worktree /gm)).toHaveLength(2)
      expect(trees).not.toMatch(/^prunable/m)
      return { head, trees }
    })
    const files = [notes, multiple]
      .flatMap((dir) =>
        readdirSync(dir, { recursive: true, withFileTypes: true }).map((entry) => {
          const file = join(entry.parentPath, entry.name)
          if (entry.isDirectory()) {
            return [relative(root, file), 'dir']
          }
          if (!entry.isFile()) {
            throw new Error('测试目录不应包含联接或链接')
          }
          return [
            relative(root, file),
            createHash('sha256').update(readFileSync(file)).digest('hex')
          ]
        })
      )
      .sort(([a], [b]) => a.localeCompare(b))
    const directories = [notes, multiple].map((dir) => {
      const { dev, ino } = statSync(dir, { bigint: true })
      expect(ino).toBeGreaterThan(0n)
      return [String(dev), String(ino)]
    })
    expect(directories[0]).not.toEqual(directories[1])
    return { files, state, directories }
  }
}

for (const blocked of [true, false]) {
  const id = blocked ? 'M002-02' : 'M002-03'
  const point = blocked ? 'keep/blocked' : 'keep/move'
  const action = blocked
    ? '独占多仓目录内的文件，安装新版并核对中止后的原目录'
    : '改到另一空目录安装新版，核对程序位置和原项目'
  test(
    `${id} · ${action}`,
    {
      annotation: [
        ...pointNotes('M002', { [point]: action }),
        { type: '环境', description: '隔离安装版' },
        {
          type: '场景',
          description: '旧安装目录包含一份普通草稿和两个仓库，各有一棵额外工作树和未跟踪文件。'
        },
        {
          type: '前提',
          description:
            '全新离线 Windows 虚拟机快照，使用 Git 和本机 NTFS。只操作本次向导创建的测试目录。'
        },
        {
          type: '范围',
          description:
            '监视本次安装的目录移动，核对两目录清单、文件散列、两仓提交与工作树登记。未测断电或单独卸载。'
        }
      ]
    },
    async ({ browserName }, info) => {
      test.skip(
        process.env.MONICA_E2E_CASE !== id || process.env.MONICA_E2E_INSTALLED !== '1',
        '仅显式选择的专机快照'
      )
      expect(browserName).toBe('chromium')
      expect(process.platform).toBe('win32')
      expect(
        Object.keys(process.env).filter((k) =>
          /^GIT_|^ORCA_|^WORKBENCH_|^VITE_|^ELECTRON_RUN_AS_NODE$/i.test(k)
        )
      ).toEqual([])
      await test.step(action, async () => {
        const expected = blocked
          ? '普通目录暂存后还原，第二个目录被锁定，向导中止且旧程序和两目录不变。'
          : '两个目录都曾暂存并恢复到旧位置，新位置只有新版安装内容。'
        await info.attach('预期', {
          body: JSON.stringify({ action, expected }),
          contentType: 'application/json'
        })
        const runId = randomUUID().replaceAll('-', '')
        const old = await install(runId, 'Old')
        const root = dirname(old.exe)
        const capture = projects(root)
        const before = capture()
        const after: Setup = JSON.parse(
          await inspectWindows('wizard', '-RunId', runId, '-Stage', 'Protect')
        )
        expect(after.root).toBe(old.root)
        expect(relative(root, after.initial)).toBe('')
        if (blocked) {
          expect(after.exe).toBe(old.exe)
          expect(after.version).toBe(old.version)
        } else {
          expect(after.exe).toBe(join(old.root, 'Relocated', 'Workbench.exe'))
          expect(after.version).not.toBe(old.version)
          expect(existsSync(old.exe)).toBe(false)
          for (const name of ['aa-notes', 'zz-projects']) {
            expect(existsSync(join(dirname(after.exe), name))).toBe(false)
          }
        }
        expect(capture()).toEqual(before)
        const moves = readFileSync(join(old.root, 'moves.txt'), 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
          .split(/\r?\n/)
          .map((p) => relative(old.root, p))
        await photo(info, action, join(old.root, blocked ? 'Blocked.png' : 'Protect.png'))
        await info.attach('实测', {
          body: JSON.stringify({
            from: old.version,
            to: after.version,
            moves,
            directories: before.directories,
            entries: before.files.length,
            heads: before.state.map((s) => s.head)
          }),
          contentType: 'text/plain'
        })
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids: [`M002/${point}`] }),
          contentType: 'application/json'
        })
      })
    }
  )
}
