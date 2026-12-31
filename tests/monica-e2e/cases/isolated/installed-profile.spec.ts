import { chromium, expect, test, type Page } from '@playwright/test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { cpSync, readFileSync, readdirSync, writeFileSync, lstatSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { readPersistedProfileState } from '../../../e2e/desktop/electron-fixtures/persisted-profile-state'
import { DEFAULT_LOCAL_ORCA_PROFILE_ID } from '../../../../src/shared/orca-profiles/orca-profiles'
import { install, inspectWindows, seed, withProgram } from '../../support/installed-runtime'
import { pointNotes } from '../../support/point-notes'
import { observedStep } from '../../support/observed-step'

const { createSeededRepo, buildFreshProfile } = createRequire(__filename)(
  '../../../tools/win-update-e2e/onboarding-profile.mjs'
)
const repos = z.object({ repos: z.array(z.object({ path: z.string() })) })
const locations = (value: unknown) =>
  repos
    .parse(value)
    .repos.map((repo) => path.resolve(repo.path))
    .sort()

async function wall(page: Page, expected: string[]) {
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof window.api?.repos?.list === 'function')
  await expect
    .poll(async () => locations({ repos: await page.evaluate(() => window.api.repos.list()) }), {
      timeout: 30000
    })
    .toEqual(expected)
  const names = page.locator('.pcard-name:visible')
  if (!(await names.count())) {
    await page.getByRole('button', { name: /^(项目墙|Project wall)$/i }).click()
  }
  await expect(names).toHaveCount(expected.length)
  for (const folder of expected) {
    await expect(
      names.filter({
        hasText:
          path.basename(folder) === 'workbench-repo' ? 'workbench-project' : path.basename(folder)
      })
    ).toHaveCount(1)
  }
  return page.screenshot()
}

for (const [id, format, condition] of [
  ['M137-02', 'SQLite', 'recommend/chooseSqlite'],
  ['M137-03', 'JSON', 'recommend/chooseJson']
] as const) {
  const first = '在已接受旧配置后添加 B，退出并重开两次'
  const action = `放入只含 C 的旧配置，选择 ${format}，查看自动重启和再次打开后的项目墙与归档`
  const json = format === 'JSON'
  test(
    `${id} · 两份配置冲突时选择 ${format}，${json ? '只恢复项目 C' : '仍有项目 A 和 B'}，两份原件均可找回`,
    {
      annotation: [
        ...pointNotes('M137', {
          ...(!json ? { 'recommend/accepted': first } : {}),
          [condition]: action
        }),
        { type: '环境', description: '隔离安装版' },
        {
          type: '场景',
          description: '旧版只登记项目 C，新版在原有项目 A 上增加了 B，升级时决定以后使用哪份。'
        },
        {
          type: '前提',
          description:
            '断网的一次性 Windows 虚拟机，使用已校验的新版正式安装包。真实登录和个人配置均不可用。'
        },
        {
          type: '范围',
          description:
            '从原生选择框操作，逐次核对实际项目路径与项目墙，在副本中读两份归档。每个选择使用干净的独立快照。'
        }
      ]
    },
    async ({ browserName }, info) => {
      test.skip(
        process.platform !== 'win32' ||
          browserName !== 'chromium' ||
          process.env.MONICA_E2E_CASE !== id ||
          process.env.MONICA_E2E_INSTALLED !== '1',
        '仅在指定的断网虚拟机运行'
      )
      expect(
        Object.keys(process.env).filter((key) =>
          /^(GIT_|ORCA_|WORKBENCH_|VITE_|ELECTRON_|NODE_OPTIONS)/i.test(key)
        )
      ).toEqual([])
      const runId = randomUUID().replaceAll('-', '')
      const setup = await install(runId, 'Profile')
      const profile = seed(setup, 'workbench')
      const a = profile.repo.path
      const b = path.join(setup.root, 'project-B')
      const c = path.join(setup.root, 'project-C')
      createSeededRepo(b)
      const incoming = buildFreshProfile({
        repo: { ...createSeededRepo(c), id: randomUUID(), displayName: 'project-C' }
      })
      incoming.settings.telemetry.optedIn = false
      const ab = [a, b].sort()
      await withProgram(setup.exe, async ({ page }) => {
        await expect
          .poll(async () =>
            locations({ repos: await page.evaluate(() => window.api.repos.list()) })
          )
          .toEqual([a])
        const result = await page.evaluate(
          async (folder) => window.api.repos.add({ path: folder }),
          b
        )
        expect('error' in result).toBe(false)
      })
      const root = path.join(profile.folder, 'profiles', DEFAULT_LOCAL_ORCA_PROFILE_ID)
      const file = path.join(root, 'orca-data.json')
      expect(lstatSync(file).isFile()).toBe(true)
      expect(locations(JSON.parse(readFileSync(file, 'utf8')))).toEqual([a])
      const reopen = (expected: string[]) =>
        withProgram(setup.exe, ({ page }) => wall(page, expected))
      const snapshots = () =>
        readdirSync(root).filter((name) => name.startsWith('profile-state-corrupt-'))
      const old = new Set(snapshots())
      const retained = readFileSync(file, 'utf8')
      const assertUnchanged = () => {
        expect(readFileSync(file, 'utf8') === retained).toBe(true)
        expect(new Set(snapshots())).toEqual(old)
      }
      await reopen(ab)
      assertUnchanged()
      const accepted = await reopen(ab)
      assertUnchanged()
      expect(locations(readPersistedProfileState(profile.folder))).toEqual(ab)
      const raw = JSON.stringify(incoming)
      writeFileSync(file, raw)
      const { port, pid } = z
        .object({ port: z.number().int().positive().max(65535), pid: z.number().int().positive() })
        .parse(JSON.parse(await inspectWindows('profile', '-RunId', runId)))
      if (!json) {
        await observedStep(
          info,
          first,
          '两次均进入 A、B。换成另一份旧配置时才出现选择框。',
          '已连续两次看到 A、B，实际冲突时检测到两个选择按钮。',
          ['M137/recommend/accepted'],
          accepted
        )
      }
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15000 })
      const expected = json ? [c] : ab
      try {
        const session = await browser.newBrowserCDPSession()
        const { processInfo } = await session.send('SystemInfo.getProcessInfo')
        await session.detach()
        expect(processInfo.find((p) => p.type === 'browser')?.id).toBe(pid)
        const main = () =>
          browser
            .contexts()[0]
            .pages()
            .find((p) => p.url().startsWith('file:') && p.url().includes('/renderer/index.html'))
        await expect.poll(() => Boolean(main()), { timeout: 30000 }).toBe(true)
        const page = main()!
        const visible = await wall(page, expected)
        await info.attach(`对照-${action} · 自动重启`, { body: visible, contentType: 'image/png' })

        await page.evaluate(() => {
          void window.api.app.quit()
        })
        await expect.poll(() => browser.isConnected(), { timeout: 30000 }).toBe(false)
      } finally {
        await browser.close()
      }
      await expect
        .poll(
          () => {
            try {
              process.kill(pid, 0)
              return false
            } catch (error) {
              return error instanceof Error && 'code' in error && error.code === 'ESRCH'
            }
          },
          { timeout: 30000 }
        )
        .toBe(true)
      const reopened = await reopen(expected)
      expect(locations(readPersistedProfileState(profile.folder))).toEqual(expected)
      const added = snapshots().filter((name) => !old.has(name))
      expect(added).toHaveLength(1)
      const archived = path.join(root, added[0])
      expect(readFileSync(path.join(archived, 'orca-data.json'), 'utf8')).toBe(raw)
      const copy = path.join(setup.root, 'archived-check')
      cpSync(archived, path.join(copy, 'profiles', DEFAULT_LOCAL_ORCA_PROFILE_ID), {
        recursive: true,
        errorOnExist: true,
        force: false
      })
      expect(locations(readPersistedProfileState(copy))).toEqual(ab)
      await info.attach(`对照-${action} · 配置选择`, {
        path: path.join(setup.root, 'Conflict.png'),
        contentType: 'image/png'
      })
      await observedStep(
        info,
        action,
        `重启两次均只显示${json ? ' C' : ' A、B'}，两份原件都已归档。`,
        `两次项目墙和磁盘一致。新增归档中 SQLite 含 A、B，JSON 与只含 C 的原文件逐字一致。`,
        [`M137/${condition}`],
        reopened
      )
    }
  )
}
