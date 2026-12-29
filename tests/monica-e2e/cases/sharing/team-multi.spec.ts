import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { groups, prepareTeams } from '../../support/team-directory'

const [a, b, c] = groups
const submit = '提交首次多选绑定'
const retry = '恢复交付组读取并在原页点重试'
const reopen = (id: string) => `从团队设置打开群 ${id}`

for (const partial of [false, true]) {
  const selected = partial ? [a, b, c] : [a, c]
  const saved = partial ? [a, c, b] : [a, c]
  const key = partial ? 'many/partial' : 'many/all'
  const checked = [`M219/${key}`]
  const steps = [
    submit,
    ...(partial ? [retry] : []),
    ...saved.map((group) => reopen(group.groupId))
  ]
  test(
    partial
      ? 'M219-03 · 首次绑定三群仅交付组失败，在原窗口只重试交付组'
      : 'M219-02 · 首次绑定两个研发组成功后自动回到项目墙，两群均可打开',
    {
      annotation: [
        ...pointNotes('M219', { [key]: steps }),
        { type: '环境', description: '本机工作树' },
        {
          type: '场景',
          description: partial
            ? '首次绑定按甲、乙、丙提交，保留成功群并补齐乙。'
            : '首次同时绑定甲、丙两个同名群。'
        },
        {
          type: '前提',
          description: `项目墙无绑定，群目录和主机同步由本机模拟。${
            partial ? '只有中间的群 102 首次读取受限。' : '两群目录均可读。'
          }`
        },
        {
          type: '范围',
          description:
            '检查本机弹窗、绑定记录、提交对象和逐群重开。未验重启、错误原因是否准确、实际群空间或主机通信。'
        }
      ]
    },
    async ({ electronApp, workbenchPage: page }, info) => {
      const ui = await prepareTeams(electronApp, page, partial ? [b] : [])
      const proof = await evidence(page, info)
      try {
        await ui.multi(selected)
        const original = await ui.dialog.elementHandle()
        await proof.check(
          submit,
          partial
            ? '保留原窗口，只有 102 待重试。仅 101、103 已绑定。'
            : '弹窗自动关闭，项目墙上 101、103 均已绑定。',
          partial ? ui.dialog : ui.trigger,
          async () => {
            await ui.submit.click()
            if (partial) {
              await expect(
                ui.dialog.getByRole('alert').filter({ hasText: '未能完成团队绑定' })
              ).toBeVisible()
              await expect(ui.combo).toHaveText('已选择 1 个群')
              await ui.selected([b])
              expect(await ui.dialog.evaluate((element, old) => element === old, original)).toBe(
                true
              )
            } else {
              await expect(ui.dialog).toBeHidden()
              await expect(ui.trigger).toBeVisible()
            }
            return `提交 ${await ui.submitted(selected)}，已绑定 ${await ui.bindings([
              a,
              c
            ])}${partial ? `，待重试 ${await ui.selected([b])}` : '，弹窗已关闭'}`
          },
          checked
        )
        if (partial) {
          await ui.recover()
          await proof.check(
            retry,
            '只重新提交 102，成功后显示交付组详情，三项绑定各有一条。',
            ui.dialog,
            async () => {
              await ui.dialog.getByRole('button', { name: '重试', exact: true }).click()
              const detail = await ui.detail(b)
              return `${detail}，累计提交 ${await ui.submitted([
                ...selected,
                b
              ])}，已绑定 ${await ui.bindings(saved)}`
            },
            checked
          )
          await ui.close.click()
          await expect(ui.dialog).toBeHidden()
        }
        for (const group of saved) {
          await proof.check(
            reopen(group.groupId),
            '仅一项与该群匹配，显示对应的群和空间编号及成员主机。',
            ui.dialog,
            async () => {
              await ui.trigger.click()
              await expect(page.getByRole('menuitem')).toHaveCount(saved.length + 1)
              await ui.item(group).click()
              return ui.detail(group)
            },
            checked
          )
          await ui.close.click()
          await expect(ui.dialog).toBeHidden()
        }
      } finally {
        await proof.close()
      }
    }
  )
}
