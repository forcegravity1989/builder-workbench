import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const actions = ['初次只读', '在线授予完全访问', '在线收回完全访问'].map(
  (phase) => `${phase}，在所有主机中分别搜索本机和共享主机的会话`
)

// Use separate isolated Claude histories. Confirm every source is indexed before testing a denial.
async function history(desktop: LocalDesktop, cwd: string, word: string) {
  const home = realpathSync.native(join(desktop.userDataDir, 'home'))
  expect(dirname(home)).toBe(realpathSync.native(desktop.userDataDir))
  const folder = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  expect(realpathSync.native(folder)).toBe(folder)
  const sessionId = randomUUID()
  const title = `Checklist ${word}`
  const rows = ['user', 'assistant'].map((role, index) =>
    JSON.stringify({
      type: role,
      sessionId,
      uuid: randomUUID(),
      cwd,
      timestamp: new Date(Date.now() - 5000 + index).toISOString(),
      message: { role, content: index ? [{ type: 'text', text: `Reviewed ${word}` }] : title }
    })
  )
  writeFileSync(join(folder, `${sessionId}.jsonl`), `${rows.join('\n')}\n`, { flag: 'wx' })
  await desktop.page.evaluate(() =>
    window.__store!.getState().updateSettingsOrThrow({
      aiVaultSearch: { enabled: true, historyDays: 1 }
    })
  )
  await expect
    .poll(
      () =>
        desktop.page.evaluate(async (query) => {
          const reply = await window.api.aiVault.searchSessions(
            { query, freshness: 'wait-until-current' },
            'local'
          )
          return reply.kind === 'results' && reply.hits.map((hit) => hit.sessionId)
        }, word),
      { timeout: 30000 }
    )
    .toEqual([sessionId])
  return { sessionId, title, word }
}

test.use({ trace: 'off' })
test(
  'M091-08 · 所有主机搜索只在完全访问期间返回共享主机的历史',
  {
    annotation: [
      ...pointNotes('M091', { 'picker/all': actions }),
      { type: '环境', description: '本机三进程' },
      {
        type: '前提',
        description: 'Windows 回环配对，三份隔离档案各自索引一段合成的 Claude 历史。'
      },
      {
        type: '场景',
        description:
          '另一台主机始终完全授权，保证只读阶段仍能选所有主机。逐次升降权，搜索三端各自的独有词。'
      },
      {
        type: '范围',
        description: '核对历史搜索界面与聚合结果中的主机和会话编号，不启动模型或验证物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await withLocalDesktop(info, async (control) => {
      info.setTimeout(420000)
      await withMembers(pair, projects.A, async ({ first, list }) => {
        const { guest, host } = pair
        const page = guest.page
        const link = await fullDesktopPair({ host: control, guest }, '对照主机')
        try {
          const peer = toRuntimeExecutionHostId(await link.connect(false))
          const owner = toRuntimeExecutionHostId(first.target.environmentId)
          const local = await history(guest, projects.B, 'bluejay')
          const remote = await history(host, projects.A, 'marigold')
          const other = await history(control, projects.B, 'evergreen')
          const member = list.getByLabel(first.name, { exact: true })
          await page.evaluate(() => {
            const state = window.__store!.getState()
            state.setRightSidebarOpen(true)
            state.setRightSidebarTab('vault')
          })
          const panel = page.locator('[class~="@container/ai-vault"]:visible')
          const input = panel.getByRole('textbox', { name: /搜索会话|Search sessions/i })
          const picker = panel.getByRole('button', {
            name: /^(会话历史主机：|Session History host:)/i
          })
          const all = /所有主机|All hosts/i
          const scope = panel.locator(
            '[aria-label^="会话历史范围"],[aria-label^="Session History scope"]'
          )
          await scope.getByTitle(/^(全部|All)$/i).click()
          const proof = await evidence(page, info)
          try {
            for (const [phase, action] of actions.entries()) {
              const full = phase === 1
              if (phase) {
                await member
                  .getByText(full ? /^(完全访问|Full access)$/i : /^(只读|Read-only)$/i)
                  .click()
              }
              await checkMode(pair, first, full ? 'full' : 'team-read')
              await proof.check(
                action,
                full ? '三台主机均能按独有词搜到原会话。' : '本机和对照主机可搜，受限主机无结果。',
                panel,
                async () => {
                  await picker.click()
                  await page.getByRole('menuitemradio', { name: all }).click()
                  await expect(picker).toHaveAccessibleName(all)
                  for (const [record, id] of [
                    [local, 'local'],
                    [other, peer],
                    [remote, owner]
                  ] as const) {
                    const allowed = full || id !== owner
                    await input.fill(record.word)
                    await expect(input).toHaveValue(record.word)
                    const found = panel.locator('[data-index]').filter({ hasText: record.word })
                    if (allowed) {
                      await expect(found).toHaveCount(1, { timeout: 20000 })
                      await expect(found).toContainText(record.title)
                    } else {
                      await expect(panel.getByRole('status')).toContainText(
                        /没有匹配的会话|没有可显示的匹配会话|No matching sessions to show/i,
                        { timeout: 20000 }
                      )
                      await expect(found).toHaveCount(0)
                    }
                    const hits = await page.evaluate(async (query) => {
                      const reply = await window.api.aiVault.searchSessions({ query }, 'all')
                      if (reply.kind !== 'results') {
                        throw new Error('所有主机搜索不可用')
                      }
                      return reply.hits.map((hit) => [hit.executionHostId, hit.sessionId])
                    }, record.word)
                    expect(hits).toEqual(allowed ? [[id, record.sessionId]] : [])
                    await expect(picker).toHaveAccessibleName(all)
                  }
                  await checkMode(pair, first, full ? 'full' : 'team-read')
                  return full
                    ? '三条结果分别命中原主机和会话编号。'
                    : '两个对照命中原编号，受限词无结果。'
                },
                ['M091/picker/all']
              )
            }
          } finally {
            await proof.close()
          }
        } finally {
          await link.revoke()
        }
      })
    })
  }
)
