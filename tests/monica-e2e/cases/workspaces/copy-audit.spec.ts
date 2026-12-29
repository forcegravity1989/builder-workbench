import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withMembers } from '../../support/permission-pair'
import { test, label } from '../../support/read-only-pair'

const action = '以只读访客导出原工作树，持有人核对本次访问记录'
const method = 'workbench.worktreeCopy.export'
const origin = 'https://127.0.0.1:1/monica-e2e/shared.git'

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
  'M093-04 · 只读访客可以导出共享工作树，主机只记录操作信息',
  {
    annotation: [
      ...pointNotes('M093', { 'access/audit': action }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '从只读工作区导出带本轮标记的文件，独立比对主机的授权、时间、来源与结果。'
      },
      {
        type: '前提',
        description: 'Windows 两份隔离配置，主机只共享临时项目，访客通过回环地址获唯一只读授权。'
      },
      {
        type: '范围',
        description:
          '核对真实导出服务和主机审计接口，操作人按隔离测试成员及授权设备核实。未验企业账号、复制对话框提交、目标导入或跨机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const marker = randomUUID()
    const file = path.join(projects.A, 'audit-probe.txt')
    writeFileSync(file, marker)
    execFileSync('git', ['-C', projects.A, 'remote', 'add', 'origin', origin], {
      windowsHide: true
    })
    await withMembers(pair, projects.A, async ({ first }) => {
      const { tree, target } = first
      const page = pair.guest.page
      const name = await page.evaluate(
        ({ tree, origin }) => {
          const state = window.__store!.getState()
          const repo = state.repos.find((r) => r.gitRemoteIdentity?.remoteUrl === origin)
          const main =
            repo && state.worktreesByRepo[repo.id]?.find((w) => w.id === tree && w.isMainWorktree)
          if (!main?.displayName) {
            throw new Error('未定位到共享来源工作树')
          }
          return main.displayName
        },
        { tree, origin }
      )
      const audit = () =>
        pair.host.page.evaluate(async (method) => {
          const { entries } = await window.api.mobile.listRuntimeAccessAudit()
          return entries.filter((e) => e.method === method)
        }, method)
      expect(await audit()).toHaveLength(0)
      const proof = await evidence(page, info)
      try {
        await proof.check(
          action,
          '访客读回来源标记，主机仅新增一条对应设备、工作树、时间和成功结果的导出记录，不含文件名、正文或导出凭据。',
          label(page),
          async () => {
            const worktree = `id:${tree}`
            const started = Date.now()
            const result = z
              .union([
                z.object({ failure: z.string() }),
                z.object({
                  id: z.string(),
                  length: z.number().int().positive(),
                  sourceWorkspace: z.string()
                })
              ])
              .parse(
                await callEnvironment(page, target.environmentId, method, {
                  worktree,
                  full: false
                })
              )
            if ('failure' in result) {
              throw new Error(result.failure)
            }
            try {
              expect(result.sourceWorkspace).toBe(name)
              expect(result.length).toBeGreaterThan(0)
              const parts: Buffer[] = []
              for (let offset = 0; offset < result.length;) {
                const { data } = z
                  .object({ data: z.string() })
                  .parse(
                    await callEnvironment(
                      page,
                      target.environmentId,
                      'workbench.worktreeCopy.read',
                      { id: result.id, offset, worktree }
                    )
                  )
                const part = Buffer.from(data, 'base64')
                expect(part.length).toBeGreaterThan(0)
                parts.push(part)
                offset += part.length
              }
              const archive = Buffer.concat(parts)
              expect(archive.length).toBe(result.length)
              expect(archive.includes(marker)).toBe(true)
              expect(archive.includes(path.basename(file))).toBe(true)
              expect(readFileSync(file, 'utf8')).toBe(marker)
              await expect.poll(async () => (await audit()).length).toBe(1)
              const [entry] = await audit()
              expect(entry.deviceId === target.deviceId).toBe(true)
              expect(entry.memberId).toBe(first.memberId)
              expect(entry.deviceName).toBe(first.name)
              expect(entry.accessMode).toBe('team-read')
              expect(entry.sourceWorkspace).toBe(name)
              expect(entry.result).toBe('allowed')
              expect(entry.at).toBeGreaterThanOrEqual(started)
              expect(entry.at).toBeLessThanOrEqual(Date.now())
              const metadata = new Set([
                'deviceId',
                'deviceName',
                'accessMode',
                'at',
                'method',
                'sourceWorkspace',
                'result',
                'requestId',
                'durationMs',
                'memberId',
                'teamGroupId'
              ])
              expect(Object.keys(entry).every((key) => metadata.has(key))).toBe(true)
              expect(
                [marker, path.basename(file), result.id].some((value) =>
                  JSON.stringify(entry).includes(value)
                )
              ).toBe(false)
              return `收到 ${archive.length} 字节，文件名和标记与来源一致。主机于 ${new Date(entry.at).toISOString()} 记录只读成员「${first.name}」从原设备导出「${name}」成功，仅一条，未含文件名、标记或导出编号。`
            } finally {
              await callEnvironment(page, target.environmentId, 'workbench.worktreeCopy.release', {
                id: result.id,
                kind: 'export'
              })
            }
          },
          ['M093/access/audit']
        )
      } finally {
        await proof.close()
      }
    })
  }
)
