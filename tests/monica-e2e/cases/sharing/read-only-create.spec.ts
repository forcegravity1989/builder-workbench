import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { withMembers, checkMode } from '../../support/permission-pair'

function trees(dir: string) {
  return execFileSync('git', ['-C', dir, 'worktree', 'list', '--porcelain'], {
    encoding: 'utf8',
    windowsHide: true
  })
}

test.use({ trace: 'off' })
test.skip(
  ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'].some((key) =>
    Boolean(process.env[key])
  ),
  '不能继承重定向 Git 目录'
)
test(
  'M092-01 · 收回完全访问后，从原窗口创建工作树，原处提示只读且两端未新增工作树',
  {
    annotation: [
      ...pointNotes('M092', ['workspace'], {
        M091: { 'enforce/create': '两端核实已收权后，从原创建窗口提交具名工作树' }
      }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '在有完全访问时打开新建工作树窗口，持有人切回只读后，访客在原窗口提交。'
      },
      {
        type: '前提',
        description: '独立临时配置和团队测试身份，主机仅回环监听，选择空白终端，不启动智能体。'
      },
      {
        type: '范围',
        description:
          '核对访客创建窗口、持有人实际拒绝记录和双方 Git 清单。未验跨机、聊天输入、审批或后台刷新。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const page = pair.guest.page
      const member = list.getByLabel(first.name, { exact: true })
      await member.getByText(/^(完全访问|Full access)$/i).click()
      await checkMode(pair, first, 'full')
      expect(await page.evaluate(async () => (await window.api.repos.list()).length)).toBe(0)
      const baseline = [trees(projects.A), trees(projects.B)]
      const name = `readonly-${randomUUID().slice(0, 8)}`
      const blank = /空白终端|Blank Terminal/i
      await page
        .locator('[data-sidebar-header-actions]')
        .getByRole('button', { name: /^(新工作区|新建工作区|New workspace)$/i })
        .click()
      const dialog = page.getByRole('dialog', { name: /创建工作树|Create worktree/i })
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(first.target.repoName)
      const input = dialog.getByPlaceholder(/输入名称|Type a name/i)
      await input.fill(name)
      const picker = dialog.locator('[data-agent-launch-picker-trigger]')
      await expect(picker).toBeEnabled()
      if (!blank.test(await picker.innerText())) {
        await picker.click()
        await page.getByRole('tab', { name: blank }).click()
      }
      await expect(picker).toContainText(blank)
      const submit = dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i })
      await expect(submit).toBeEnabled()
      const original = await dialog.elementHandle()
      await member.getByText(/^(只读|Read-only)$/i).click()
      await checkMode(pair, first, 'team-read')
      const relativePath = 'shared-create-check.txt'
      const file = join(projects.A, relativePath)
      const readShared = async () => {
        const result = await callEnvironment(page, first.target.environmentId, 'files.read', {
          worktree: `id:${first.tree}`,
          relativePath
        })
        expect(result).toMatchObject({ content: readFileSync(file, 'utf8') })
      }
      writeFileSync(file, '提交前', { flag: 'wx' })
      await readShared()
      const proof = await evidence(page, info)
      try {
        await proof.check(
          '两端核实已收权后，从原创建窗口提交具名工作树',
          '主机审计显示当前访客因只读被拒，创建窗口原处显示简短说明，两端 Git 清单不变，仍能读取主机文件。',
          dialog,
          async () => {
            expect(await dialog.evaluate((node, old) => node === old, original)).toBe(true)
            await expect(input).toHaveValue(name)
            await expect(picker).toContainText(blank)
            await expect(dialog).toContainText(first.target.repoName)
            await expect(submit).toBeEnabled()
            await checkMode(pair, first, 'team-read')
            const since = Date.now()
            await submit.click()
            await expect
              .poll(() =>
                pair.host.page.evaluate(
                  async ({ deviceId, since, memberId }) => {
                    const { entries } = await window.api.mobile.listRuntimeAccessAudit({ since })
                    return entries
                      .filter(
                        (e) =>
                          e.at >= since &&
                          e.deviceId === deviceId &&
                          e.memberId === memberId &&
                          e.method === 'worktree.create'
                      )
                      .map((e) => [e.accessMode, e.result, e.errorCode])
                  },
                  { deviceId: first.target.deviceId, since, memberId: first.memberId }
                )
              )
              .toEqual([['team-read', 'denied', 'forbidden']])
            const message = dialog.getByRole('alert')
            await expect(message).toContainText(/只读|read-only/i)
            await expect(message).not.toContainText(/请让主机持有人|grant full access/i)
            expect(await dialog.evaluate((node, old) => node === old, original)).toBe(true)
            expect([trees(projects.A), trees(projects.B)]).toEqual(baseline)
            expect(await page.evaluate(async () => (await window.api.repos.list()).length)).toBe(0)
            writeFileSync(file, '拒绝后')
            await readShared()
            return `原窗口提示「${await message.innerText()}」，拒绝后仍读到主机新内容，主机只读拒绝一次，两端没有新增 ${name}。`
          },
          ['M091/enforce/create']
        )
      } finally {
        await proof.close()
      }
    })
  }
)
