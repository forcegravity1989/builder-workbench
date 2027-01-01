import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { agentSessionContextSnapshotRoot } from '../../../../src/main/native-chat/conversation-context/agent-session-context-snapshots'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { installClaudeStubForGolden } from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { git } from '../../support/version-projects'

import { checkCopyTerminals, installTerminal, terminalSteps } from './copy-terminals'

const title = 'Review the release checklist'
const sourceName = '交接来源机'
const remoteHistory = '切到来源机，从会话历史展开同名 Claude 记录'
const localHistory = '切回本机，展开同名记录核对另一编号和原文'
const required = '选择仅交接会话但暂不选择记录，查看启动按钮'
const receive = '选中来源机的英文会话，按目标默认分支交接完整记录，核对本机智能体的首条输入'
const reveal = '点击后台启动成功通知，打开同一份工作树和聊天'

function record(profile: string, cwd: string, answer: string, question = title) {
  const id = randomUUID()
  const home = realpathSync.native(path.join(profile, 'home'))
  expect(path.dirname(home)).toBe(realpathSync.native(profile))
  const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${id}.jsonl`)
  const text = `${[question, answer]
    .map((content, index) => {
      const role = index ? 'assistant' : 'user'
      return JSON.stringify({
        type: role,
        sessionId: id,
        uuid: randomUUID(),
        cwd,
        timestamp: new Date(Date.now() - 5000 + index).toISOString(),
        message: { role, content: index ? [{ type: 'text', text: content }] : content }
      })
    })
    .join('\n')}\n`
  writeFileSync(file, text, { flag: 'wx' })
  return { id, file, text, answer }
}

function prepare(root: string) {
  const stub = installClaudeStubForGolden(root)
  const entry = path.join(stub.binDir, 'receipt.cjs')
  const file = path.join(stub.binDir, 'receipt.jsonl')
  // Keep the actual process cwd beside the first user frame. Version probes never receive a frame.
  writeFileSync(
    entry,
    `
 require(${JSON.stringify(path.resolve('tests/e2e/fixtures/structured-claude-stub.cjs'))})
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const frame=JSON.parse(line)
   if(frame.type==='user')require('node:fs').appendFileSync(${JSON.stringify(file)},JSON.stringify({cwd:process.cwd(),message:frame.message})+'\\n')
 })
 `,
    { flag: 'wx' }
  )
  const wrapper = path.join(stub.binDir, 'receipt.cmd')
  writeFileSync(
    wrapper,
    `@echo off\r\n"${process.execPath}" "${entry}" "${stub.launchLogPath}" %*\r\n`,
    { flag: 'wx' }
  )
  return { ...stub, wrapper, file, terminal: installTerminal(stub.binDir) }
}

const test = projectTest.extend<{ offline: ReturnType<typeof prepare> }>({
  offline: async ({ projects }, provide) => provide(prepare(path.dirname(projects.A))),
  launchEnv: async ({ offline }, provide) => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    const rest = (process.env[key] ?? '')
      .split(path.delimiter)
      .filter(
        (dir) =>
          path.isAbsolute(dir) &&
          !['', '.cmd', '.exe', '.bat', '.com', '.ps1'].some((ext) =>
            existsSync(path.join(dir, `claude${ext}`))
          )
      )
    await provide({
      [key]: [offline.binDir, ...rest].join(path.delimiter),
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
    })
  },
  seededRepoPath: async ({ projects }, provide) => {
    const origin = 'http://127.0.0.1:1/team/release-notes.git'
    const repo = projects.A
    git(repo, 'remote', 'add', 'origin', origin)
    const source = path.join(projects.B, 'source')
    git(projects.B, 'clone', '--no-hardlinks', repo, source)
    git(source, 'remote', 'set-url', 'origin', origin)
    writeFileSync(path.join(source, 'only-source.txt'), 'Source commit')
    git(source, 'add', 'only-source.txt')
    git(source, 'commit', '-m', 'Source-only change')
    writeFileSync(path.join(source, 'untracked.txt'), 'Not committed')
    writeFileSync(path.join(repo, '.worktreeinclude'), 'local.txt\nfixtures/\n')
    writeFileSync(path.join(repo, '.gitignore'), 'local.txt\nfixtures/\n')
    git(repo, 'add', '.worktreeinclude', '.gitignore')
    git(repo, 'commit', '-m', 'Target branch')
    writeFileSync(path.join(repo, 'local.txt'), 'Local settings')
    mkdirSync(path.join(repo, 'fixtures'))
    writeFileSync(path.join(repo, 'fixtures', 'sample.txt'), 'Target fixture')
    await provide(repo)
  }
})

test.use({ trace: 'off', workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' } })
test(
  'M094-02 · 区分两台主机的同名记录，只把所选会话交给本机新工作树的聊天',
  {
    annotation: [
      ...pointNotes(
        'M094',
        {
          'select/required': required,
          'branch/default': receive,
          'branch/include': receive,
          'context/full': receive,
          'language/received': receive
        },
        {
          M112: { 'filter/host': [remoteHistory, localHistory] },
          M095: { 'background/structured': [receive, reveal], ...terminalSteps }
        }
      ),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 隔离桌面仅回环配对。项目同源但两端分支不同，历史同名、编号和英文回复不同。目标程序为 Orca 离线 Claude 和 Codex 替身。'
      },
      {
        type: '场景',
        description:
          '从配对主机仅交接会话，读取目标进程收到的首条输入、快照、目录、分支与建树配置，再从成功通知打开聊天。另从两棵树复制到终端，核对实际启动和启动拒绝。'
      },
      {
        type: '范围',
        description:
          '实测接口使用两份独立桌面和临时历史文件。在目标主进程注入一次终端启动拒绝。未验物理双机、真实在线模型、重装后续聊和 Bot 接管。'
      }
    ]
  },
  async ({ electronApp, workbenchPage: page, projects, offline }, info) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '仅 Windows 回环配对'
    )
    const identity = await electronApp.evaluate(({ app }) => ({
      pid: process.pid,
      userDataDir: app.getPath('userData')
    }))
    const guest: LocalDesktop = {
      ...identity,
      page,
      restart: async () => {
        throw new Error('交接时不能重启')
      }
    }
    const local = record(guest.userDataDir, projects.A, 'Keep the local blue checklist.')
    const base = path.join(path.dirname(projects.A), 'copies')
    mkdirSync(base)
    const command = `"${offline.wrapper}"`
    const repo = await page.evaluate(
      async ({ command, base }) => {
        const state = window.__store!.getState()
        const id = state.activeRepoId
        if (!id) {
          throw new Error('未登记目标项目')
        }
        await state.updateRepo(id, { worktreeBasePath: base, worktreeBaseRef: 'main' })
        await state.updateSettingsOrThrow({
          nativeChatProviders: { claude: true, codex: true },
          defaultTuiAgent: 'claude',
          claudeCodeThemeSyncOffer: 'settled',
          agentCmdOverrides: { claude: command }
        })
        return id
      },
      { command, base }
    )
    await selectMain(page, 'project-A', null)
    await withLocalDesktop(info, async (host) => {
      info.setTimeout(480000)
      const source = path.join(projects.B, 'source')
      const remote = record(host.userDataDir, source, 'Keep the remote amber checklist.')
      expect(remote.id).not.toBe(local.id)
      const other = record(
        host.userDataDir,
        projects.B,
        'Exclude this unrelated conversation.',
        'Review unrelated tasks'
      )
      const name = await host.page.evaluate(async (path) => {
        const added = await window.api.repos.add({ path })
        if ('error' in added) {
          throw new Error('未登记来源项目')
        }
        return added.repo.displayName
      }, source)
      await selectMain(host.page, name, null)
      const pairing = await fullDesktopPair({ host, guest }, sourceName)
      const proof = await evidence(page, info)
      try {
        const env = await pairing.connect(false)
        const tree = await selectMain(page, name, env)
        const owner = toRuntimeExecutionHostId(env)
        await page.evaluate(() => {
          const s = window.__store!.getState()
          s.setRightSidebarOpen(true)
          s.setRightSidebarTab('vault')
        })
        const scope = page.locator(
          '[aria-label^="会话历史范围"],[aria-label^="Session History scope"]'
        )
        await scope.getByTitle(/^(全部|All)$/i).click()
        const picker = page.getByRole('button', {
          name: /^(会话历史主机：|Session History host:)/i
        })
        const row = page
          .locator('[data-index]')
          .filter({ has: page.getByText(title, { exact: true }) })
          .filter({ has: page.getByTestId('ai-vault-session-toggle-details') })
        for (const isLocal of [false, true]) {
          const selected = isLocal ? local : remote
          const target: 'local' | typeof owner = isLocal ? 'local' : owner
          const label = isLocal ? /本地 Windows|Local Windows/i : new RegExp(sourceName)
          await proof.check(
            isLocal ? localHistory : remoteHistory,
            '只显示当前主机该项目的同名记录，编号与展开后的英文回复对应。',
            row,
            async () => {
              await picker.click()
              await page.getByRole('menuitemradio', { name: label }).click()
              await expect(picker).toHaveAccessibleName(label)
              await expect
                .poll(
                  () =>
                    page.evaluate(
                      async ({ target, title }) => {
                        const result = await window.api.aiVault.listSessions({
                          executionHostScope: target,
                          force: true
                        })
                        return result.sessions
                          .filter((s) => s.title === title)
                          .map((s) => [s.sessionId, s.agent, s.executionHostId ?? 'local'])
                      },
                      { target, title }
                    ),
                  { timeout: 30000 }
                )
                .toEqual([[selected.id, 'claude', target]])
              await expect(row).toHaveCount(1, { timeout: 30000 })
              await row.hover()
              const detail = row.getByTestId('ai-vault-session-toggle-details')
              if ((await detail.getAttribute('aria-expanded')) !== 'true') {
                await detail.click()
              }
              await expect(row).toContainText(selected.answer)
              await expect(row).not.toContainText((isLocal ? remote : local).answer)
              return `当前编号 ${selected.id}，展开后显示 ${selected.answer}`
            },
            ['M112/filter/host']
          )
        }
        await page.evaluate(() => window.__store!.getState().setRightSidebarOpen(false))
        const dialog = page.getByRole('dialog', { name: '复制并继续' })
        const sessions = dialog.getByRole('combobox', { name: '来源会话' })
        const start = dialog.getByRole('button', { name: '交接并启动' })
        await proof.check(
          required,
          '来源范围内有一条可用记录。未选择时交接不可提交。',
          dialog,
          async () => {
            await page
              .locator(
                `[data-worktree-sidebar] [role=option][data-worktree-id=${JSON.stringify(tree)}]`
              )
              .click({ button: 'right' })
            await page.getByRole('menuitem', { name: '复制到其他机器…', exact: true }).click()
            await expect(
              dialog.getByRole('combobox', { name: '目标项目' }).locator('option:checked')
            ).toContainText('project-A')
            await expect(sessions.locator('option')).toHaveCount(2, { timeout: 30000 })
            await dialog.getByRole('combobox', { name: '继续方式' }).selectOption('session')
            await expect(sessions).toHaveValue('')
            await expect(sessions.locator('option').nth(1)).toContainText(title)
            await expect(start).toBeDisabled()
            return '仅当前工作树的一条会话可选，未选择时启动按钮禁用。'
          },
          ['M094/select/required']
        )
        await sessions.selectOption({ index: 1 })
        const context = dialog.getByRole('combobox', { name: /^(上下文|Context)$/i })
        await context.click()
        await page.getByRole('option', { name: /^(完整记录|Full transcript)$/i }).click()
        await expect(context).toContainText(/完整记录|Full transcript/i)
        await expect(dialog.getByPlaceholder('使用目标项目默认分支')).toHaveValue('')
        await expect(dialog.locator('[data-agent-launch-picker-trigger]')).toContainText(/Claude/i)
        expect(
          await page.evaluate(
            async () => (await window.api.settings.get()).agentCmdOverrides?.claude
          )
        ).toBe(command)
        const success = page.locator('[data-sonner-toast]').filter({ hasText: '工作会话已启动' })
        const notification = success.getByRole('button', { name: '打开工作树' })
        const current = () => page.evaluate(() => window.__store!.getState().activeWorktreeId)
        const destination = () =>
          page.evaluate((repo) => {
            const s = window.__store!.getState()
            return (s.worktreesByRepo[repo] ?? [])
              .filter((w) => !w.isMainWorktree)
              .flatMap((w) =>
                (s.unifiedTabsByWorktree[w.id] ?? [])
                  .filter((t) => t.contentType === 'agent-session')
                  .map((t) => ({ tree: w.id, path: w.path, session: t.entityId }))
              )
          }, repo)
        let actual: Awaited<ReturnType<typeof destination>> = []
        await proof.check(
          receive,
          '弹窗收起，进度出现，来源保持活动。目标聊天收到中文引导和原英文问答，起点和配置来自目标主机。',
          notification,
          async () => {
            expect(await current()).toBe(tree)
            const observer = await page.evaluateHandle((tree) => {
              let switched = false
              const stop = window.__store!.subscribe((s) => {
                if (s.activeWorktreeId !== tree) {
                  switched = true
                }
              })
              return {
                get switched() {
                  return switched
                },
                stop
              }
            }, tree)
            try {
              await start.click()
              await expect(dialog).toBeHidden()
              await expect(
                page
                  .locator('[data-sonner-toast]')
                  .filter({ hasText: /正在准备会话上下文|正在启动工作会话|正在传输|正在创建/ })
                  .first()
              ).toBeVisible()
              await expect(notification).toBeVisible({ timeout: 90000 })
              await notification.hover()
              await expect.poll(destination).toHaveLength(1)
              actual = await destination()
              const copy = actual[0]
              expect(copy.session).toBeTruthy()
              const root = realpathSync.native(copy.path)
              expect(root.startsWith(realpathSync.native(base) + path.sep)).toBe(true)
              expect(git(root, 'rev-parse', 'HEAD')).toBe(git(projects.A, 'rev-parse', 'main'))
              expect(git(root, 'rev-parse', 'HEAD')).not.toBe(git(source, 'rev-parse', 'HEAD'))
              for (const file of ['only-source.txt', 'untracked.txt']) {
                expect(existsSync(path.join(root, file))).toBe(false)
              }
              expect(readFileSync(path.join(root, 'local.txt'), 'utf8')).toBe('Local settings')
              expect(readFileSync(path.join(root, 'fixtures', 'sample.txt'), 'utf8')).toBe(
                'Target fixture'
              )
              await expect.poll(() => existsSync(offline.file)).toBe(true)
              const frames = readFileSync(offline.file, 'utf8').trim().split(/\r?\n/)
              const receipt = z
                .object({
                  cwd: z.string(),
                  message: z.object({
                    content: z.array(z.object({ type: z.string(), text: z.string().optional() }))
                  })
                })
                .parse(JSON.parse(frames[0]))
              expect(realpathSync.native(receipt.cwd)).toBe(root)
              const prompt = receipt.message.content.map((block) => block.text).join('\n')
              expect(prompt).toContain('请根据以下上下文继续之前在 Monica 会话中的工作。')
              expect(prompt).toContain('继续前请从此路径读取完整的已保存聊天记录')
              for (const line of [title, remote.answer]) {
                expect(prompt).toContain(line)
              }
              for (const excluded of [local.answer, other.answer]) {
                expect(prompt).not.toContain(excluded)
              }
              const snapshot = prompt
                .split(/\r?\n/)
                .find((line) => path.isAbsolute(line) && line.endsWith('.txt'))
              if (!snapshot) {
                throw new Error('首条输入没有完整快照路径')
              }
              expect(path.dirname(realpathSync.native(snapshot))).toBe(
                realpathSync.native(agentSessionContextSnapshotRoot(guest.userDataDir))
              )
              const transcript = readFileSync(snapshot, 'utf8')
              expect(transcript).toBe(remote.text)
              for (const line of [title, remote.answer]) {
                expect(transcript).toContain(line)
              }
              for (const excluded of [local.answer, other.answer]) {
                expect(transcript).not.toContain(excluded)
              }
              expect(readFileSync(remote.file, 'utf8')).toBe(remote.text)
              expect(await observer.evaluate((state) => state.switched)).toBe(false)
              return `目标聊天 ${copy.session} 在目标分支工作树收到中文引导及 ${remote.answer}，快照与源记录一致，来源仍为活动页。`
            } finally {
              await observer.evaluate((state) => state.stop())
            }
          },
          [
            'M094/branch/default',
            'M094/branch/include',
            'M094/context/full',
            'M094/language/received',
            'M095/background/structured'
          ]
        )
        const chat = page.locator('[data-native-chat-root="true"]:visible')
        await proof.check(
          reveal,
          '点击通知后进入副本，目标记录中的原聊天显示相同英文标记。',
          chat,
          async () => {
            expect(await current()).toBe(tree)
            await notification.click()
            await expect.poll(current).toBe(actual[0].tree)
            await expect(chat).toContainText(remote.answer)
            expect(await destination()).toEqual(actual)
            const history = await page.evaluate(
              (sessionId) =>
                window.api.runtime.call({
                  method: 'agentSession.history',
                  params: { sessionId, direction: 'tail', limit: 20 }
                }),
              actual[0].session
            )
            expect(history).toMatchObject({ ok: true, result: { ok: true } })
            expect(JSON.stringify(history)).toContain(remote.answer)
            return '主机历史命中同一英文回复，点击通知后打开原副本唯一结构化聊天。'
          },
          ['M095/background/structured']
        )
        await checkCopyTerminals({
          page,
          host: host.page,
          app: electronApp,
          proof,
          repo,
          base,
          env,
          target: projects.A,
          sources: projects.B,
          file: offline.terminal,
          checkChat: async () => {
            expect(await destination()).toEqual(actual)
            expect(readFileSync(path.join(actual[0].path, 'local.txt'), 'utf8')).toBe(
              'Local settings'
            )
            const history = await page.evaluate(
              (sessionId) =>
                window.api.runtime.call({
                  method: 'agentSession.history',
                  params: { sessionId, direction: 'tail', limit: 20 }
                }),
              actual[0].session
            )
            expect(history).toMatchObject({ ok: true, result: { ok: true } })
            expect(JSON.stringify(history)).toContain(remote.answer)
          }
        })
      } finally {
        await proof.close().finally(pairing.revoke)
      }
    })
  }
)
