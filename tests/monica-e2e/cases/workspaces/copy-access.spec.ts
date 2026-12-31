import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const target = '持有人切回只读，访客尝试继续写入、建树和重新导入'
const source = '持有人改为个人项目，访客从原工作树续读和重新导出'

test.use({ trace: 'off' })
test.skip(
  [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES'
  ].some((key) => Boolean(process.env[key])),
  '不能继承重定向 Git 目录'
)
test(
  'M093-05 · 复制期间收回权限，访客不能继续导入或取走已取消共享的副本',
  {
    annotation: [
      ...pointNotes('M093', { 'access/target': target, 'access/revoke': source }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description:
          '同一成员先向共享主机申请导入，再从只读项目导出，持有人分别收回写入和读取权限。'
      },
      {
        type: '前提',
        description: 'Windows 两个隔离桌面进程，回环配对，临时团队项目包含大于一块的测试文件。'
      },
      {
        type: '范围',
        description:
          '核对真实主机的传输拒绝、Git 清单及来源文件。截图仅显示成员权限，未验目标选择器、物理双机或会话启动。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', projects.A, ...args], { windowsHide: true, encoding: 'utf8' })
    git('remote', 'add', 'origin', 'https://127.0.0.1:1/monica-e2e/access.git')
    const file = join(projects.A, 'transfer.bin')
    const bytes = randomBytes(512 * 1024)
    writeFileSync(file, bytes)
    const trees = () => git('worktree', 'list', '--porcelain')
    const before = trees()
    expect(before.match(/^worktree /gm)).toHaveLength(1)
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const host = pair.host.page
      const member = list.getByLabel(first.name, { exact: true })
      const call = (op: string, params: unknown) =>
        callEnvironment(
          pair.guest.page,
          first.target.environmentId,
          `workbench.worktreeCopy.${op}`,
          params
        )
      const repo = await host.evaluate(async (dir) => {
        const row = (await window.api.repos.list()).find((r) => r.path === dir)
        if (!row || row.projectVisibility !== 'team') {
          throw new Error('需要已共享的临时仓库')
        }
        return row.id
      }, projects.A)
      await member.getByText(/^(完全访问|Full access)$/i).click()
      await checkMode(pair, first, 'full')
      const proof = await evidence(host, info)
      const leases: { id: string; kind: 'import' | 'export' }[] = []
      const failures: unknown[] = []
      const expectDenied = async (
        request: Promise<unknown>,
        reason: RegExp,
        kind?: 'import' | 'export'
      ) => {
        let reply: unknown
        try {
          reply = await request
        } catch (error) {
          if (!(error instanceof Error)) {
            throw error
          }
          expect(error.message).toMatch(reason)
          return
        }
        const opened = z.object({ id: z.string().uuid() }).safeParse(reply)
        if (kind && opened.success) {
          leases.push({ id: opened.data.id, kind })
        }
        throw new Error('收权后请求未按预期拒绝')
      }
      try {
        await proof.check(
          target,
          '同一连接可写入首块，降权后追加、完成和新建导入均明确提示只读，主机仍只有原树。',
          member,
          async () => {
            const begin = () => call('beginImport', { length: 2 })
            const { id } = z.object({ id: z.string().uuid() }).parse(await begin())
            leases.push({ id, kind: 'import' })
            const write = (offset: number) => call('write', { id, offset, data: 'YQ==' })
            await write(0)
            await member.getByText(/^(只读|Read-only)$/i).click()
            await checkMode(pair, first, 'team-read')
            const denied = /只读|read-only/i
            await expectDenied(write(1), denied)
            await expectDenied(call('finish', { id, repo: `id:${repo}` }), denied)
            await expectDenied(begin(), denied, 'import')
            expect(trees()).toBe(before)
            return '首块写入成功，切回只读后三次请求均被只读策略拒绝，Git 清单仍为一棵树。'
          },
          ['M093/access/target']
        )
        await proof.check(
          source,
          '只读时能取得首块。项目转为个人后原传输和新导出均因项目不可复制被拒，连接有效，源文件未变。',
          member,
          async () => {
            const worktree = `id:${first.tree}`
            const start = () => call('export', { worktree, full: false })
            const { id, length } = z
              .object({ id: z.string().uuid(), length: z.number() })
              .parse(await start())
            leases.push({ id, kind: 'export' })
            const read = (offset: number) => call('read', { worktree, id, offset })
            const chunk = z.object({ data: z.string() }).parse(await read(0))
            const offset = Buffer.from(chunk.data, 'base64').length
            expect(offset).toBeGreaterThan(0)
            expect(offset).toBeLessThan(length)
            expect(
              await host.evaluate(async (repoId) => {
                await window.api.repos.update({
                  repoId,
                  updates: { projectVisibility: 'personal' }
                })
                return (await window.api.repos.list()).find((r) => r.id === repoId)
                  ?.projectVisibility
              }, repo)
            ).toBe('personal')
            const denied = /该工作树无法从当前共享主机复制/
            await expectDenied(read(offset), denied)
            await expectDenied(start(), denied, 'export')
            await checkMode(pair, first, 'team-read')
            expect(readFileSync(file).equals(bytes)).toBe(true)
            expect(trees()).toBe(before)
            return `改为个人前读到 ${offset} 字节，改后续读和重开均明确拒绝复制。成员仍在线，来源文件逐字节一致。`
          },
          ['M093/access/revoke']
        )
      } catch (error) {
        failures.push(error)
      } finally {
        for (const lease of leases) {
          await call('release', lease).catch((error: unknown) => failures.push(error))
        }
        await proof.close().catch((error: unknown) => failures.push(error))
      }
      if (failures.length) {
        throw new AggregateError(failures, '复制权限核对或回收失败，首项为原始错误')
      }
    })
  }
)
