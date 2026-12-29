import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const together = '展开助手列表查看本地和远端的同名助手'
const filter = '在 Bot 选项中只选远端主机'
const restore = '恢复显示所有主机'
const remoteName = '协作主机乙'

test.use({ trace: 'off' })
test(
  'M123-03 · 跨主机同名助手按创建先后编号，只看远端后序号消失，恢复全部后重新显示',
  {
    annotation: [
      ...pointNotes('M123', {
        'hosts/bot': [together, restore],
        'ordinal/pair': together,
        'ordinal/filter': [together, filter, restore]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '在两份独立桌面创建大小写不同的同名助手，在访客侧栏筛选主机。' },
      {
        type: '前提',
        description: 'Windows 本机回环配对。访客先创建 Review，主人再创建 review，不启动模型。'
      },
      {
        type: '范围',
        description:
          '只验两位普通助手及筛选后的编号重算。不含群、共享助手、主机别名、三人同名或物理双机。'
      }
    ]
  },
  async ({ pair }, info) => {
    const page = pair.guest.page
    await withLocalBots(page, ['Review'], async ([first]) => {
      await withLocalBots(pair.host.page, ['review'], async ([second]) => {
        expect(first.createdAt).toBeLessThan(second.createdAt)
        const pairing = await fullDesktopPair(pair, remoteName)
        const proof = await evidence(page, info)
        try {
          const environment = await pairing.connect(false)
          const list = page.locator('[data-bot-sidebar-list]')
          const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
          await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
          if (await expand.isVisible()) {
            await expand.click()
          }
          const local = list.locator(`[data-bot-sidebar-entry="local/${first.id}"]`)
          const remote = list.locator(
            `[data-bot-sidebar-entry="runtime:${encodeURIComponent(environment)}/${second.id}"]`
          )
          const badge = 'span[title].tabular-nums'
          const verify = async (onlyRemote: boolean) => {
            await expect(remote.getByText(second.name, { exact: true })).toBeVisible({
              timeout: 30000
            })
            await expect(remote.getByText(remoteName, { exact: true })).toBeVisible()
            if (onlyRemote) {
              await expect(local).toHaveCount(0)
              await expect(remote.locator(badge)).toHaveCount(0)
              return '只剩协作主机乙的 review，原名未变，序号已消失。'
            }
            await expect(local.getByText(first.name, { exact: true })).toBeVisible()
            const machine = local.getByText(/^(本地 Windows|Local Windows)$/i)
            await expect(machine).toBeVisible()
            await expect(local.locator(badge)).toHaveCount(0)
            await expect(remote.locator(badge)).toHaveText('2')
            await expect(remote.locator(badge)).toBeVisible()
            return `${await machine.innerText()} 的 Review 无编号，协作主机乙的 review 显示 2。`
          }
          const choose = async (all: boolean) => {
            const options = page.getByRole('button', { name: /^Bot (选项|options)/i })
            await options.hover()
            await options.click()
            const hosts = page
              .getByRole('menuitem')
              .filter({ has: page.getByText(/^(主机|Hosts)$/i) })
            await hosts.focus()
            await page.keyboard.press('ArrowRight')
            const row = page.getByRole('menuitemcheckbox', {
              name: all ? /所有主机|All hosts/i : /协作主机乙/
            })
            await row.click()
            await expect(row).toHaveAttribute('aria-checked', 'true')
            await page.keyboard.press('Escape')
            await expect(row).toBeHidden()
            if (await hosts.isVisible()) {
              await page.keyboard.press('Escape')
            }
            await expect(hosts).toBeHidden()
            return verify(!all)
          }
          await proof.check(
            together,
            '两位助手分别显示本地主机和协作主机乙，只有后创建的助手显示 2。',
            list,
            () => verify(false),
            ['M123/hosts/bot', 'M123/ordinal/pair', 'M123/ordinal/filter']
          )
          await proof.check(
            filter,
            '本地助手隐藏，远端助手保留原名且不再编号。',
            list,
            () => choose(false),
            ['M123/ordinal/filter']
          )
          await proof.check(
            restore,
            '原来两位助手重新出现，只有远端助手恢复 2。',
            list,
            () => choose(true),
            ['M123/hosts/bot', 'M123/ordinal/filter']
          )
        } finally {
          await proof.close()
          await pairing.revoke()
        }
      })
    })
  }
)
