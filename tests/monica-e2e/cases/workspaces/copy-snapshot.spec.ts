import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { RuntimeClient } from '../../../../src/cli/runtime/client'
import { launchHeadlessPairedRuntimeHost } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { verifyRuntimeListener } from '../../support/loopback'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'

// The URL identifies the repository only. Clone from the local seed before making a private commit.
const origin = 'https://127.0.0.1:1/monica-e2e/manual.git'
function git(dir: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-C',
      dir,
      '-c',
      'commit.gpgSign=false',
      '-c',
      `core.hooksPath=${path.join(dir, '.git', 'disabled-hooks')}`,
      '-c',
      'user.name=Monica E2E',
      '-c',
      'user.email=e2e@example.com',
      ...args
    ],
    { windowsHide: true, encoding: 'utf8', stdio: 'pipe' }
  ).trimEnd()
}
const tracked = 'manual.txt'
function snapshot(dir: string) {
  const read = (file: string) => readFileSync(path.join(dir, file), 'utf8')
  return {
    head: git(dir, 'rev-parse', 'HEAD'),
    commit: git(dir, 'show', `HEAD:${tracked}`),
    index: git(dir, 'show', `:${tracked}`),
    working: read(tracked),
    extra: read('extra.txt'),
    ignored: read('private.log'),
    status: git(
      dir,
      'status',
      '--porcelain',
      '--ignored',
      '--',
      tracked,
      'extra.txt',
      'private.log'
    )
      .split(/\r?\n/)
      .sort()
  }
}
const test = projectTest.extend({
  seededRepoPath: async ({ projects }, provideFixture) => {
    const source = projects.A
    git(source, 'remote', 'add', 'origin', origin)
    git(source, 'clone', '--no-hardlinks', source, path.join(path.dirname(source), 'destination'))
    writeFileSync(path.join(source, '.gitignore'), 'private.log\n')
    const file = path.join(source, tracked)
    writeFileSync(file, 'unpublished')
    git(source, 'add', tracked, '.gitignore')
    git(source, 'commit', '-m', 'Unpublished snapshot')
    writeFileSync(file, 'staged')
    git(source, 'add', tracked)
    writeFileSync(file, 'working')
    writeFileSync(path.join(source, 'extra.txt'), 'extra')
    writeFileSync(path.join(source, 'private.log'), 'ignored')
    await provideFixture(source)
  }
})
test.skip(process.env.MONICA_E2E_PAIRED !== '1', '需显式选择本机双进程用例')
test.skip(
  [
    'ORCA_PAIRING_CODE',
    'ORCA_REMOTE_PAIRING',
    'ORCA_ENVIRONMENT',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES'
  ].some((key) => Boolean(process.env[key])),
  '不能继承远程目标或重定向 Git 目录'
)
test.use({ trace: 'off', workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' } })
const transfer = '用原生复制服务传输副本并在两端逐项读回'
test(
  'M093-03 · 未推送提交、索引、工作目录和额外文件在副本中保持原样',
  {
    annotation: [
      ...pointNotes('M093', {
        'snapshot/head': transfer,
        'snapshot/index': transfer,
        'snapshot/extra': transfer,
        'snapshot/ignored': transfer
      }),
      {
        type: '场景',
        description: '从本机导出工作树，经回环配对传输到同仓项目，用 Git 与文件系统分别检查两端。'
      },
      { type: '环境', description: '本机双进程' },
      { type: '前提', description: '两个隔离配置，目标克隆早于最后一次本地提交。' },
      {
        type: '范围',
        description:
          '只验复制服务生成的真实工作树和来源保留。未验对话框提交、会话、代理、链接或跨机传输。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    test.setTimeout(180000)
    const client = await electronApp.evaluate(({ app }) => ({
      pid: process.pid,
      profile: app.getPath('userData')
    }))
    await verifyRuntimeListener(client.profile, client.pid)
    await handleStatusNotice(page)
    const source = projects.A
    const target = path.join(path.dirname(source), 'destination')
    git(target, 'remote', 'set-url', 'origin', origin)
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const store = window.__store!
          await store.getState().fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
          const state = store.getState()
          return state.repos.find((r) => r.id === state.activeRepoId)?.gitRemoteIdentity?.remoteUrl
        })
      )
      .toBe(origin)
    const before = snapshot(source)
    expect(before).toEqual({
      head: git(source, 'rev-parse', 'HEAD'),
      commit: 'unpublished',
      index: 'staged',
      working: 'working',
      extra: 'extra',
      ignored: 'ignored',
      status: ['!! private.log', '?? extra.txt', 'MM manual.txt']
    })
    const old = git(target, 'rev-parse', 'HEAD')
    expect(old).toBe(git(source, 'rev-parse', 'HEAD^'))
    const local = new RuntimeClient(client.profile, 60000, null, null)
    const tree = await page.evaluate((dir) => {
      const state = window.__store!.getState()
      const repo = state.repos.find((r) => r.id === state.activeRepoId)
      const main = repo && state.worktreesByRepo[repo.id]?.find((t) => t.isMainWorktree)
      if (!main || main.path !== dir || state.runtimeEnvironments.length) {
        throw new Error('需要独立的来源工作树')
      }
      return main.id
    }, source)
    const card = page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${tree}"]`)
    await expect(card).toBeVisible()
    const host = await launchHeadlessPairedRuntimeHost({
      pinnedServePort: true,
      loopbackOnly: true
    })
    try {
      await verifyRuntimeListener(
        host.userDataDir,
        await host.app.evaluate(() => process.pid),
        host.pinnedPort
      )
      expect(host.client.isRemote).toBe(false)
      const {
        result: { repo }
      } = await host.client.call<{ repo: { id: string } }>('repo.add', {
        path: target,
        kind: 'git',
        displayName: '接收副本'
      })
      await expect
        .poll(
          async () =>
            (await host.client.call<{ worktrees: { id: string }[] }>('worktree.list', {})).result
              .worktrees
        )
        .toHaveLength(1)
      const id = await selectPairedRuntimeEnvironment(page, {
        name: '副本测试机',
        pairingUrl: host.offer.pairingUrl,
        reusedProfile: false
      })
      expect(
        await page.evaluate(() =>
          window.__store!.getState().setActiveRuntimeEnvironmentPreference(null)
        )
      ).toBe(true)
      await expect(card).toBeVisible()
      const proof = await evidence(page, info)
      try {
        await proof.check(
          transfer,
          '目标新增唯一独立工作树，提交、索引、未暂存内容、未跟踪及忽略文件与未变化的来源一致。',
          card,
          async () => {
            const worktree = `id:${tree}`
            const remote = (op: string, args: unknown) =>
              callEnvironment(page, id, `workbench.worktreeCopy.${op}`, args)
            const { result: bundle } = await local.call<
              { id: string; length: number } | { failure: string }
            >('workbench.worktreeCopy.export', { worktree, full: false })
            if ('failure' in bundle) {
              throw new Error(bundle.failure)
            }
            try {
              const upload = z
                .object({ id: z.string() })
                .parse(await remote('beginImport', { length: bundle.length }))
              const imported = z.object({
                copy: z.object({ worktree: z.object({ path: z.string(), id: z.string() }) })
              })
              const finish = { id: upload.id, repo: `id:${repo.id}` }
              let dest: { path: string; id: string }
              let discarded = false
              try {
                for (let offset = 0; offset < bundle.length;) {
                  const {
                    result: { data }
                  } = await local.call<{ data: string }>('workbench.worktreeCopy.read', {
                    id: bundle.id,
                    offset,
                    worktree
                  })
                  const size = Buffer.from(data, 'base64').length
                  expect(size).toBeGreaterThan(0)
                  await remote('write', { id: upload.id, offset, data })
                  offset += size
                }
                const result = z
                  .union([z.object({ failure: z.string() }), imported])
                  .parse(await remote('finish', finish))
                if ('failure' in result) {
                  discarded = true
                  throw new Error(result.failure)
                }
                dest = result.copy.worktree
              } catch (error) {
                if (!discarded) {
                  try {
                    await remote('release', { id: upload.id, kind: 'import' })
                  } catch (cleanup) {
                    throw new AggregateError([error, cleanup], '传输失败且无法回收临时导入')
                  }
                }
                throw error
              }
              await remote('release', { id: upload.id, kind: 'import' })
              const replay = imported.parse(await remote('finish', finish))
              expect(replay.copy.worktree.id).toBe(dest.id)
              const trees = git(target, 'worktree', 'list', '--porcelain')
                .split(/\r?\n/)
                .filter((s) => s.startsWith('worktree '))
                .map((s) => path.resolve(s.slice(9)))
              expect(trees).toEqual([path.resolve(target), path.resolve(dest.path)])
              expect(path.resolve(dest.path)).not.toBe(path.resolve(source))
              expect(path.resolve(dest.path)).not.toBe(path.resolve(target))
              expect(git(target, 'rev-parse', 'HEAD')).toBe(old)
              expect(snapshot(dest.path)).toEqual(before)
              expect(snapshot(source)).toEqual(before)
              return `目标提交 ${before.head.slice(0, 10)}，同一文件依次为 unpublished、staged、working。额外文件状态 ${before.status.join('、')}。来源不变，释放传输后重读回执仍为同一棵树。`
            } finally {
              await local.call('workbench.worktreeCopy.release', { id: bundle.id, kind: 'export' })
            }
          },
          [
            'M093/snapshot/head',
            'M093/snapshot/index',
            'M093/snapshot/extra',
            'M093/snapshot/ignored'
          ]
        )
      } finally {
        await proof.close()
      }
    } finally {
      await host.dispose()
    }
  }
)
