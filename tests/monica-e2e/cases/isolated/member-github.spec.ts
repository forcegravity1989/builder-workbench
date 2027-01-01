import { existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { requireOfflineVm } from '../../support/offline-windows-vm'
import { memberVersion, memberVersionTest } from '../../support/task-version-members'
import { pointNotes } from '../../support/point-notes'

const change = '在后端仓的第 31 号任务修改正文，刷新后分别读取两个仓'
const restore = '恢复后端仓的原文，确认前端仓同号任务从未被改写'
const condition = 'M223/identity/editGitHub'
const folder = (a: string) => path.join(path.dirname(a), 'offline-bin')
const original = ['Frontend issue 31', 'Backend issue 31']
const test = memberVersionTest.extend({
  registerPostElectronShutdownCleanup: async (
    { registerPostElectronShutdownCleanup },
    provideFixture
  ) => {
    requireOfflineVm('M223-04')
    if (
      Object.entries(process.env).some(
        ([key, value]) =>
          value &&
          /^(?:GH_|GITHUB_TOKEN|CODEHUB_|GIT_ASKPASS|GIT_CONFIG_COUNT|GIT_CONFIG_PARAMETERS|NODE_OPTIONS|SSH_AUTH_SOCK|ORCA_CLI_COMMAND)/i.test(
            key
          )
      )
    ) {
      throw new Error('仅可使用无账号、无 Git 配置注入的临时测试机')
    }
    await provideFixture(registerPostElectronShutdownCleanup)
  },
  launchEnv: async ({ launchEnv, projects }, provideFixture) => {
    const dir = folder(projects.A)
    copyFileSync(path.join(__dirname, 'member-github.cjs'), path.join(dir, 'gh-fixture.cjs'))
    for (const [index, name] of ['member-alpha', 'member-beta'].entries()) {
      writeFileSync(path.join(dir, `${name}.txt`), original[index], { flag: 'wx' })
    }
    const key = Object.keys(launchEnv).find((k) => k.toLowerCase() === 'path')!
    const paths = String(launchEnv[key])
      .split(';')
      .filter(
        (d) =>
          path.isAbsolute(d) &&
          !d.includes('%') &&
          !['gh', 'codehub-cli'].some((name) =>
            ['', '.exe', '.cmd', '.bat', '.ps1', '.com'].some((ext) =>
              existsSync(path.join(d, name + ext))
            )
          )
      )
    expect(existsSync(path.join(dir, 'gh.exe'))).toBe(true)
    await provideFixture({ ...launchEnv, [key]: [dir, ...paths].join(';') })
  }
})

test(
  'M223-04 · 只修改后端仓的 GitHub 任务，前端仓同号任务保持原文',
  {
    annotation: [
      ...pointNotes('M223', { 'identity/editGitHub': [change, restore] }),
      { type: '环境', description: '离线命令行专机' },
      {
        type: '场景',
        description:
          '前端仓 member-alpha 和后端仓 member-beta 都有第 31 号任务，均只随父项目导入，退出后销毁临时数据。'
      },
      {
        type: '前提',
        description: '一次性断网 Windows 测试机使用两个临时仓，保存各自不同的原文。'
      },
      {
        type: '范围',
        description:
          '通过桌面修改和恢复正文。列表与详情由测试数据提供，写入走实际主进程，独立核对离线 gh 收到的仓库、编号和正文。未连接真实 GitHub。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const dir = folder(projects.A)
    const ui = await memberVersion(page, electronApp, projects, dir)
    const proof = await evidence(page, info)
    const body = (text: string) => page.getByText(text, { exact: true })
    const marker = `Backend check ${randomUUID()}`
    const read = () =>
      ['member-alpha', 'member-beta'].map((name) =>
        readFileSync(path.join(dir, `${name}.txt`), 'utf8')
      )
    const patch = (text: string) => ({
      target: 'repos/monica-fixture/member-beta/issues/31',
      body: text
    })
    async function edit(before: string, after: string, expected: ReturnType<typeof patch>[]) {
      await expect(body(before)).toBeVisible()
      await page.getByRole('button', { name: /^(编辑描述|Edit description)$/i }).click()
      const editor = page
        .locator('.ProseMirror[contenteditable="true"]')
        .filter({ hasText: before })
      await expect(editor).toHaveCount(1)
      await editor.click()
      await page.keyboard.press('Control+a')
      await page.keyboard.insertText(after)
      requireOfflineVm('M223-04')
      await page.getByRole('button', { name: /^(保存|Save)$/i, exact: true }).click()
      await expect(
        page.getByRole('button', { name: /^(编辑描述|Edit description)$/i })
      ).toBeVisible({ timeout: 20000 })
      await expect(body(after)).toBeVisible()
      expect(read()).toEqual([original[0], after])
      await page.keyboard.press('Escape')
      await expect(body(after)).toBeHidden()
      const offset = (await ui.probe.jsonValue()).queries.length
      await page.getByRole('button', { name: /^(刷新 GitHub 工作|Refresh GitHub work)$/ }).click()
      await expect
        .poll(async () => {
          const { queries, byId } = await ui.probe.jsonValue()
          return queries.slice(offset).map((id) => byId[id])
        })
        .toContain('member-beta')
      const count = (await ui.probe.jsonValue()).details.length
      await ui.beta.click()
      await expect
        .poll(async () => (await ui.probe.jsonValue()).details.slice(count))
        .toContain('member-beta')
      await expect(body(after)).toBeVisible()
      expect(await ui.read()).toEqual(ui.initial)
      expect(read()).toEqual([original[0], after])
      const writes = readFileSync(path.join(dir, 'patches.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      expect(writes).toEqual(expected)
      return `后端仓刷新后显示“${after}”，前端仓仍是“${original[0]}”。累计写入 ${
        writes.length
      } 次，目标都是 member-beta #31。`
    }
    try {
      await proof.check(
        change,
        '只有后端仓的正文出现本次标记，前端仓仍是原文。',
        body(marker),
        async () => {
          expect(read()).toEqual(original)
          await ui.enter()
          await ui.narrow()
          await ui.beta.click()
          return edit(original[1], marker, [patch(marker)])
        },
        [condition]
      )
      await proof.check(
        restore,
        '两仓恢复为各自原文，两次写入都只发往后端仓。',
        body(original[1]),
        () => edit(marker, original[1], [patch(marker), patch(original[1])]),
        [condition]
      )
    } finally {
      await proof.close()
      await ui.close(info)
    }
  }
)
