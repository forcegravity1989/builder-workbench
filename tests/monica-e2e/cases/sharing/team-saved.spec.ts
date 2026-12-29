import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { test as base, evidence, FailedObservation } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRestart, type RestartShell } from '../../support/restart'
import { groups, installGroupService, groupUi } from '../../support/team-directory'

const [a, b, c] = groups
type Service = Awaited<ReturnType<typeof installGroupService>>
const test = base.extend<{
  session: { shell: RestartShell; service: () => Service }
  outcome: 'ok' | 'all' | 'partial'
}>({
  outcome: ['ok', { option: true }],
  session: async ({ seededRepoPath, outcome }, provideFixture, info) => {
    let service: Service | undefined
    await withRestart(
      info,
      async (shell) => {
        await attachRepoAndOpenTerminal(shell.page, seededRepoPath)
        await provideFixture({
          shell,
          service: () => {
            if (!service) {
              throw new Error('未挂载群服务')
            }
            return service
          }
        })
      },
      'completed',
      async (app) => {
        service = await installGroupService(
          app,
          service || outcome === 'ok' ? [] : outcome === 'partial' ? [b] : [a, b, c],
          false,
          true
        )
      }
    )
  },
  workbenchPage: async ({ session }, provideFixture) => provideFixture(session.shell.page)
})

const choose = '先搜索研发组选择甲，再搜索交付组选择乙'

async function checkAdded(
  page: RestartShell['page'],
  ui: Awaited<ReturnType<typeof groupUi>>,
  proof: Awaited<ReturnType<typeof evidence>>
) {
  await proof.check(
    '从团队设置点添加团队并打开群列表',
    '甲和乙已添加且禁用，丙的同名研发组仍可选。',
    page.getByRole('listbox'),
    async () => {
      await ui.trigger.click()
      await page.getByRole('menuitem', { name: '添加团队' }).click()
      await ui.combo.click()
      for (const group of [a, b]) {
        await expect(ui.option(group)).toContainText('已添加')
        await expect(ui.option(group)).toHaveAttribute('aria-disabled', 'true')
      }
      await expect(ui.option(c)).toBeEnabled()
      return `${await ui.option(a).innerText()}，${await ui.option(b).innerText()}，丙可选`
    }
  )
  await proof.check(
    '点击已添加的甲的研发组',
    '群列表仍打开，没有待选群，绑定按钮仍不可用，未新增绑定请求。',
    page.getByRole('listbox'),
    async () => {
      await ui.selected([])
      await expect(ui.submit).toBeDisabled()
      await ui.submitted([a, b])
      await ui.attemptAdded(a)
      await ui.bindings([a, b])
      return `点击甲所在行后待选为零，提交按钮禁用，累计提交 ${await ui.submitted([a, b])}`
    }
  )
}

async function addThird(
  page: RestartShell['page'],
  ui: Awaited<ReturnType<typeof groupUi>>,
  proof: Awaited<ReturnType<typeof evidence>>
) {
  await proof.check(
    '重启后点添加团队，再点已绑定的研发组',
    '已绑定的群仍然不能选。点击后，同名的另一个研发组仍可添加。',
    page.getByRole('listbox'),
    async () => {
      await ui.trigger.click()
      await page.getByRole('menuitem', { name: '添加团队' }).click()
      await ui.combo.click()
      for (const group of [a, b]) {
        await expect(ui.option(group)).toContainText('已添加')
        await expect(ui.option(group)).toHaveAttribute('aria-disabled', 'true')
      }
      await ui.attemptAdded(a)
      await expect(ui.option(c)).toBeEnabled()
      await ui.submitted([])
      return `重启后尚未提交新绑定，可选项为${await ui.option(c).innerText()}`
    }
  )
  await proof.check(
    '选择丙的研发组',
    '单选后候选列表收起，只显示群 103 和空间 503。',
    ui.dialog,
    async () => {
      await ui.option(c).click()
      await expect(ui.search).toBeHidden()
      await expect(ui.combo).toHaveText(c.name)
      return ui.selected([c])
    }
  )
  await proof.check(
    '绑定丙的研发组',
    '弹窗显示丙的目录，三个绑定各有一条。',
    ui.dialog,
    async () => {
      await ui.submit.click()
      const detail = await ui.detail(c)
      await ui.submitted([c])
      return `${detail}，绑定 ${await ui.bindings([a, b, c])}`
    }
  )
}

for (const outcome of ['ok', 'all', 'partial'] as const) {
  const partial = outcome === 'partial'
  const unavailable = outcome !== 'ok'
  test.describe(
    partial ? '首次只有中间群失败' : unavailable ? '首次全部失败' : '首次全部成功',
    () => {
      test.use({ outcome })
      const point = unavailable ? `retry/${outcome}` : 'multi/saved'
      const ids = [`M198/${point}`]
      const selected = unavailable ? [a, b, c] : [a, b]
      const pending = partial ? [b] : unavailable ? selected : []
      const saved = partial ? [a, c, b] : selected
      const bind = unavailable ? '同时绑定三个群' : '同时绑定研发组和交付组'
      const reason = '核对原窗口的具体失败原因'
      const retry = partial ? '在原窗口只重试交付组' : '在原窗口重试三个群'
      const open = (name: string, id: string) => `重启后打开${name} ${id}`
      const steps = [
        bind,
        ...(unavailable ? [reason, retry] : []),
        ...selected.map((g) => open(g.name, g.groupId))
      ]
      test(
        partial
          ? 'M198-04 · 中间群受限时保留首尾绑定，只重试中间群并重启逐群读回'
          : unavailable
            ? 'M198-03 · 三群全部受限时保留选择，重试成功后重启仍能逐群打开'
            : 'M198-02 · 跨搜索词绑定两群，确认禁选，重启逐群读回后添加同名群',
        {
          annotation: [
            ...(unavailable
              ? pointNotes('M198', { [point]: steps })
              : [
                  ...pointNotes('M198', ['multi', 'duplicate']),
                  ...pointNotes('M198', { 'multi/selection': choose, 'multi/saved': steps }).filter(
                    (note) => note.type.startsWith('验收条件/')
                  )
                ]),
            { type: '环境', description: '本机重启' },
            {
              type: '场景',
              description: partial
                ? '按顺序绑定三群，只有交付组限流，恢复后补齐并重开客户端。'
                : unavailable
                  ? '群目录均限流，恢复后只重试一次。'
                  : '一次连接两群后确认不能重复绑定。重启逐群核对，再追加另一个同名研发组。'
            },
            {
              type: '前提',
              description: `空白隔离配置，复用原数据目录启动新进程。外部群服务使用本机响应，初次提交${
                partial ? '只有群 102 返回限流。' : unavailable ? '全部返回限流。' : '均可读。'
              }`
            },
            {
              type: '范围',
              description: '核对本机绑定、弹窗和重启后的目录请求及实际详情。未验真实群服务。'
            }
          ]
        },
        async ({ session }, info) => {
          const { shell } = session
          const ui = await groupUi(shell.page, session.service(), [])
          const proof = await evidence(shell.page, info)
          const failures: unknown[] = []
          async function success() {
            await expect(ui.dialog).toBeHidden()
            await expect(ui.trigger).toBeVisible()
            const requests = await ui.submitted([...selected, ...pending])
            return `自动关闭，累计提交 ${requests}，已绑定 ${await ui.bindings(selected)}`
          }
          try {
            await (unavailable
              ? ui.multi(selected)
              : proof.check(
                  choose,
                  '显示已选择两个群，101 对应 501，102 对应 502。',
                  ui.dialog,
                  () => ui.multi(selected),
                  ['M198/multi/selection']
                ))
            const original = await ui.dialog.elementHandle()
            const alert = ui.dialog.getByRole('alert').filter({ hasText: '未能完成团队绑定' })
            await proof.check(
              bind,
              partial
                ? '保留原窗口，101 和 103 已保存，仅交付组 102 待重试。'
                : unavailable
                  ? '保留原窗口，三个群全部留待重试，没有保存绑定。'
                  : '返回项目墙，101 和 102 各保存一次。',
              unavailable ? ui.dialog : ui.trigger,
              async () => {
                await ui.submit.click()
                if (!unavailable) {
                  return success()
                }
                await expect(alert).toBeVisible()
                await expect(ui.combo).toHaveText(`已选择 ${pending.length} 个群`)
                expect(await ui.dialog.evaluate((element, old) => element === old, original)).toBe(
                  true
                )
                const bound = await ui.bindings(partial ? [a, c] : [])
                return `原窗口保留，提交 ${await ui.submitted(selected)}，已绑定 ${bound || '无'}，待重试 ${await ui.selected(pending)}`
              },
              ids
            )
            if (!unavailable) {
              try {
                await checkAdded(shell.page, ui, proof)
                await ui.search.press('Escape')
                await expect(ui.search).toBeHidden()
                await ui.close.click()
                await expect(ui.dialog).toBeHidden()
              } catch (error) {
                failures.push(error)
              }
            } else {
              try {
                await proof.check(
                  reason,
                  '原窗口说明本次读取失败是限流。',
                  alert,
                  async () => {
                    try {
                      await expect(alert).toContainText('限流')
                    } catch {
                      throw new FailedObservation(
                        `未说明限流，实际提示为「${await alert.innerText()}」。`
                      )
                    }
                    return alert.innerText()
                  },
                  ids
                )
              } catch (error) {
                // A misleading explanation must not hide retry and persistence results.
                failures.push(error)
              }
              await ui.recover()
              await proof.check(
                retry,
                partial
                  ? '只再提交 102，显示交付组详情，三群各保存一次。'
                  : '只重新提交这三个群，成功后自动关闭，每个群只保存一次。',
                partial ? ui.dialog : ui.trigger,
                async () => {
                  await ui.dialog.getByRole('button', { name: '重试', exact: true }).click()
                  if (partial) {
                    const detail = await ui.detail(b)
                    return `${detail}，累计提交 ${await ui.submitted([...selected, ...pending])}，已绑定 ${await ui.bindings(saved)}`
                  }
                  return success()
                },
                ids
              )
              if (partial) {
                await ui.close.click()
                await expect(ui.dialog).toBeHidden()
              }
            }
          } finally {
            await proof.close()
          }

          const next = await shell.restart()
          const reopened = await groupUi(next, session.service(), saved)
          const after = await evidence(next, info)
          try {
            for (const group of selected) {
              await after.check(
                open(group.name, group.groupId),
                '该群在菜单里只出现一次，重新读取的成员和主机与群、空间编号一一对应。',
                reopened.dialog,
                async () => {
                  await reopened.trigger.click()
                  const menu = next.getByRole('menuitem')
                  await expect(menu).toHaveCount(selected.length + 1)
                  const row = unavailable
                    ? reopened.item(group)
                    : menu.filter({ hasText: group.name })
                  await expect(row).toHaveCount(1)
                  const before = (await reopened.observed()).reads.length
                  await row.click()
                  await expect
                    .poll(async () => (await reopened.observed()).reads.slice(before))
                    .toEqual([group.groupId])
                  await expect(reopened.dialog).toHaveAttribute('aria-busy', 'false')
                  await reopened.submitted([])
                  return reopened.detail(group)
                },
                ids
              )
              await reopened.close.click()
              await expect(reopened.dialog).toBeHidden()
            }
            if (!unavailable) {
              await addThird(next, reopened, after)
            }
          } finally {
            await after.close()
          }
          if (failures.length) {
            throw new AggregateError(
              failures,
              unavailable
                ? '重试及重启读回已核对，绑定失败原因检查未通过'
                : '重启前的重复添加检查未通过'
            )
          }
        }
      )
    }
  )
}
