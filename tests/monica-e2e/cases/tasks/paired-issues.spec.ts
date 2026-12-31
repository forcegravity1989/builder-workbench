import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { callPairedRuntime } from '../../../e2e/app-fixtures/paired-client-host-session'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { writeOfflineProviders } from '../../support/local-desktop'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import {
  focusActiveTerminalInput,
  waitForActivePanePtyId
} from '../../../e2e/terminal/input/terminal'
import { splitMarkerEchoCommand } from '../../../e2e/terminal/input/terminal-marker-echo-command'
import { getTerminalContentForPtyId } from '../../../e2e/terminal/lifecycle/terminal-pty-readiness'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { git } from '../../support/version-projects'

const list = '在本机项目看第 31 号议题，再进入队友项目打开任务'
const detail = '打开队友项目的第 31 号议题，核对标题和正文'
const link = '从详情打开创建工作区窗口，核对带入的议题地址后取消'
const terminal = '返回队友项目的工作区，在终端输出本次校验文字'
// Only corporate CodeHub remotes support viewer-side access without local registration.
const host = 'codehub-monica-fixture.huawei.com'

function commands(root: string, user: 'viewer' | 'owner') {
  const bin = join(root, user)
  writeOfflineProviders(bin)
  writeFileSync(
    join(bin, 'codehub-cli-fixture.cjs'),
    `
const fs = require('node:fs')
const args = process.argv.slice(2)
const project = args[args.indexOf('-p')+1]
const user = '${user}'
const read = args[0]==='issue' && (args[1]==='list' || args[1]==='view')
if (args[0]==='--version' || args[0]==='version') console.log('1.3.4')
else if (args[0]==='auth' && args[1]==='status') console.log('LOGIN yes ' + user)
else if (read && args[args.indexOf('-H')+1]==='${host}' &&
    ['fixture/project-A','fixture/project-B'].includes(project)) {
  fs.appendFileSync(__dirname+'/reads.txt',args[1]+' '+project+' '+user+'\\n')
  const item = {
    iid:31, title:project+' '+user, description:'Issue body for '+project+' by '+user,
    state:'opened', web_url:'https://${host}/'+project+'/-/issues/31',
    updated_at:'2026-12-16T01:00:00Z'
  }
  if (args[1]==='list') console.log(JSON.stringify([item]))
  else if (args[2]==='31') console.log(JSON.stringify(item))
  else process.exitCode=1
} else if (args.includes('list')) console.log('[]')
else process.exitCode=1
`
  )
  return bin
}

function requests(bin: string) {
  const file = join(bin, 'reads.txt')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\r?\n/) : []
}

test.use({
  trace: 'off',
  desktopBins: async ({ projects }, provide) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '仅用于 Windows 本机配对'
    )
    const root = dirname(projects.A)
    await provide({ guest: commands(root, 'viewer'), host: commands(root, 'owner') })
  }
})

async function register(page: Page, path: string, name: string) {
  git(path, 'remote', 'add', 'origin', `https://${host}/fixture/${name}.git`)
  return page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error('未能登记临时项目')
    }
    return result.repo.id
  }, path)
}

async function remoteOutput(page: Page, environment: string, tree: string, marker: string) {
  const result = await callPairedRuntime<{ terminals: { handle?: string }[] }>(
    page,
    environment,
    'terminal.list',
    { worktree: `id:${tree}`, requireFreshPtyLiveness: true }
  )
  for (const { handle } of result.terminals) {
    if (!handle) {
      continue
    }
    const read = await callPairedRuntime<{ terminal: { tail: string[] } }>(
      page,
      environment,
      'terminal.read',
      { terminal: handle, limit: 80 }
    )
    if (read.terminal.tail.some((line) => line.includes(marker))) {
      return true
    }
  }
  return false
}

test(
  'M071-01 · 用本机身份查看队友的同号议题，回到工作区后终端仍在队友主机',
  {
    annotation: [
      ...pointNotes('M071', {
        'local/account': [list, detail],
        'local/detail': [detail, link],
        'local/terminal': terminal
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '从本机 A 切到队友 B，看同号议题的来源，再回 B 操作终端。' },
      {
        type: '前提',
        description:
          'Windows 隔离桌面回环配对，完全访问。两个 CodeHub 仓都有第 31 号议题，双方临时命令各有独立身份。'
      },
      {
        type: '范围',
        description:
          '核对离线命令执行位置、详情带到创建窗口的地址和配对终端。不创建工作区，未验剪贴板、网页跳转、真实账号或物理双机。'
      }
    ]
  },
  async ({ pair, projects, desktopBins }, info) => {
    if (!desktopBins) {
      throw new Error('缺少双端隔离命令目录')
    }
    const page = pair.guest.page
    await register(page, projects.A, 'project-A')
    const repo = await register(pair.host.page, projects.B, 'project-B')
    const tree = await selectMain(pair.host.page, 'project-B', null)
    await ensureTerminalVisible(pair.host.page)
    const pairing = await fullDesktopPair(pair, '协作主机乙')
    try {
      const environment = await pairing.connect(false)
      const proof = await evidence(page, info)
      const tasks = page.locator('[data-contextual-tour-target="sidebar-tasks"]')
      const heading = (project: string) =>
        page.getByRole('heading', { name: `fixture/${project} viewer`, exact: true })
      const title = page.locator('h1').filter({ hasText: 'fixture/project-B viewer' })
      const local = () => requests(desktopBins.guest)
      const partner = () => requests(desktopBins.host)
      const keys = ['M071/local/account']
      try {
        await proof.check(
          list,
          '两仓都有第 31 号议题。切到 B 只显示 B 的标题，读取请求由本机 viewer 发出。',
          heading('project-B'),
          async () => {
            await selectMain(page, 'project-A', null)
            await tasks.click()
            await expect(heading('project-A')).toBeVisible({ timeout: 30000 })
            await expect(page.getByText('#31', { exact: true }).first()).toBeVisible()
            expect(local()).toContain('list fixture/project-A viewer')
            await page.keyboard.press('Escape')
            await expect(heading('project-A')).toBeHidden()
            const start = local().length
            const other = partner().length
            expect(await selectMain(page, 'project-B', environment)).toBe(tree)
            await tasks.click()
            await expect(heading('project-B')).toBeVisible({ timeout: 30000 })
            await expect(heading('project-A')).toHaveCount(0)
            expect(local().slice(start)).toContain('list fixture/project-B viewer')
            expect(partner().slice(other)).not.toContain('list fixture/project-B owner')
            return `A 与 B 的议题列表均由 viewer 读取，切换后显示 ${await heading('project-B').innerText()}`
          },
          keys
        )
        await proof.check(
          detail,
          '标题、编号和正文属于 B。本机 viewer 按 B 的仓库地址读取详情，队友端未代查。',
          title,
          async () => {
            const start = local().length
            const other = partner().length
            await heading('project-B').click()
            await expect(title).toContainText('#31')
            await expect(
              page.getByText('Issue body for fixture/project-B by viewer', { exact: true })
            ).toBeVisible({ timeout: 30000 })
            expect(local().slice(start)).toContain('view fixture/project-B viewer')
            expect(partner().slice(other)).not.toContain('view fixture/project-B owner')
            return `${await title.innerText()}，本机 viewer 读取 B 的正文，队友没有读取详情。`
          },
          [...keys, 'M071/local/detail']
        )
        const pill = page.locator('[data-workspace-source-pill]')
        await proof.check(
          link,
          '创建窗口带入 B 的第 31 号议题，来源地址与 B 的远程仓库一致。',
          pill,
          async () => {
            await page
              .getByRole('button', { name: /从 Issue 启动工作区|Start workspace from issue/i })
              .click()
            await expect(pill).toContainText('fixture/project-B viewer')
            const modal = await page.evaluate(() => window.__store!.getState().modalData)
            const url = `https://${host}/fixture/project-B/-/issues/31`
            expect(modal).toMatchObject({
              linkedWorkItem: { repoId: repo, provider: 'codehub', type: 'issue', number: 31, url }
            })
            return `创建窗口带入 ${url}`
          },
          ['M071/local/detail']
        )
        await page.keyboard.press('Escape')
        await expect(pill).toBeHidden()
        await proof.check(
          terminal,
          '终端回显本次唯一文字，队友主机在 B 工作树的终端历史里也读到它。',
          page.locator('[data-terminal-overlay-tab-id]:visible .xterm-screen:visible').first(),
          async () => {
            await page.keyboard.press('Escape')
            await expect(heading('project-B')).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(heading('project-B')).toBeHidden()
            await expect
              .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
              .toBe(tree)
            await ensureTerminalVisible(page, 30000)
            const id = await waitForActivePanePtyId(page, 30000)
            const suffix = randomUUID().slice(0, 8)
            const marker = `MONICA-${suffix}`
            await focusActiveTerminalInput(page)
            await page.keyboard.insertText(splitMarkerEchoCommand('MONICA-', suffix))
            await page.keyboard.press('Enter')
            await expect
              .poll(
                async () => (await getTerminalContentForPtyId(page, id, 8192)).includes(marker),
                { timeout: 30000 }
              )
              .toBe(true)
            await expect
              .poll(() => remoteOutput(page, environment, tree, marker), { timeout: 30000 })
              .toBe(true)
            return `本机画面和队友主机 B 的终端均有 ${marker}。`
          },
          ['M071/local/terminal']
        )
      } finally {
        await proof.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
