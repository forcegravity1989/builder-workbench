import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { observeReload, pressGuestKey, withRefreshPage } from '../../support/refresh'

const observeDelayedReloads = () => new Promise<void>((resolve) => setTimeout(resolve, 1800))
const mod = process.platform === 'darwin' ? 'Cmd+R' : 'Ctrl+R'
const shortcuts = [
  ['F5', 'refresh/f5'],
  [mod, 'refresh/native']
] as const
for (const editing of [false, true]) {
  const id = editing ? '02' : '01'
  test(
    `M099-${id} · ${editing ? '编辑地址时按 F5 保留草稿' : `正文按 F5 和 ${mod} 各刷新当前网页一次`}`,
    {
      annotation: [
        ...pointNotes(
          'M099',
          editing
            ? ['address']
            : {
                'refresh/f5': '点击正文并按 F5',
                'refresh/native': `点击正文并按 ${mod}`
              }
        ),
        {
          type: '场景',
          description: editing
            ? '修改网址尚未提交时按 F5，保留草稿和焦点，网页与工作台都不刷新。'
            : `点击网页正文，依次按 F5 和 ${mod}，当前网页每次各更新一次，工作台保持原样。`
        },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: '隔离 Electron 使用默认绑定，内置浏览器打开本机无缓存计数页。'
        },
        {
          type: '范围',
          description: '仅验证当前页的定向输入，未覆盖物理键盘、系统快捷键、改键及多页。'
        }
      ]
    },
    async ({ workbenchPage: page, electronApp }, info) => {
      const proof = await evidence(page, info)
      try {
        await withRefreshPage(page, async ({ web, address, url, pageId, requests, read }) => {
          const origin = await page.evaluate(() => performance.timeOrigin)
          async function documentAt(n: number) {
            await expect.poll(read).toBe(`文档 ${n}`)
            expect(requests()).toBe(n)
            const shell = await page.evaluate(() => performance.timeOrigin)
            expect(shell).toBe(origin)
            return `${await read()}，文档请求 ${requests()} 次，工作台启动时间 ${shell}`
          }
          await proof.check('打开网页', '首次请求显示文档 1。', web, () => documentAt(1))
          await proof.check('点击刷新按钮', '正文显示文档 2，工作台保持原样。', web, async () => {
            await page
              .locator('[data-browser-overlay-tab-id]')
              .filter({ has: page.locator('webview:visible') })
              .getByRole('button', { name: /^(刷新|重新加载|重新載入|Reload)$/i })
              .click()
            return documentAt(2)
          })
          const observer = await observeReload(page)
          try {
            if (!editing) {
              for (const [i, [key, condition]] of shortcuts.entries()) {
                const n = i + 3
                await proof.check(
                  `点击正文并按 ${key}`,
                  `网页收到正确的快捷键，仅触发一次普通刷新，正文更新为文档 ${n}。`,
                  web,
                  async () => {
                    const events = await pressGuestKey(
                      electronApp,
                      web,
                      url,
                      key === mod ? 'R' : 'F5'
                    )
                    await documentAt(n)
                    await observeDelayedReloads()
                    const actual = await documentAt(n)
                    const commands = await observer.evaluate((o) => o.commands)
                    expect(commands).toEqual(Array(n - 2).fill(`普通刷新 ${pageId}`))
                    return `${key} 送达 ${events.join('、')}，累计指令 ${commands.join('、')}，${actual}`
                  },
                  [`M099/${condition}`]
                )
              }
              return
            }
            const draft = `${url}-draft`
            await proof.check('编辑地址暂不提交', '地址栏获焦并显示草稿。', address, async () => {
              await address.click()
              await address.fill(draft)
              await expect(address).toBeFocused()
              await expect(address).toHaveValue(draft)
              return `当前输入为 ${await address.inputValue()}`
            })
            await proof.check(
              '地址栏按 F5',
              '输入框收到 F5，保留焦点和草稿，无刷新指令、请求或工作台重载。',
              address,
              async () => {
                const delivery = await address.evaluateHandle((input) => {
                  const event = { key: '', trusted: false }
                  input.addEventListener(
                    'keydown',
                    (e) => {
                      if (!(e instanceof KeyboardEvent)) {
                        return
                      }
                      event.key = e.key
                      event.trusted = e.isTrusted
                    },
                    { capture: true, once: true }
                  )
                  return event
                })
                try {
                  await page.keyboard.press('F5')
                  expect(await delivery.jsonValue(), '地址栏须收到 F5').toEqual({
                    key: 'F5',
                    trusted: true
                  })
                } finally {
                  await delivery.dispose()
                }
                // Observe delayed reloads after confirming delivery to the input.
                await observeDelayedReloads()
                await expect(address).toBeFocused()
                await expect(address).toHaveValue(draft)
                const actual = await documentAt(2)
                const commands = await observer.evaluate((o) => o.commands)
                expect(commands).toEqual([])
                return `输入框收到 F5，仍聚焦，草稿 ${await address.inputValue()}，刷新指令 ${commands.length} 条，${actual}`
              }
            )
          } finally {
            await observer.evaluate((o) => o.close())
            await observer.dispose()
          }
        })
      } finally {
        await proof.close()
      }
    }
  )
}

const background = 'M099/refresh/background'
test(
  'M099-04 · 正文按 F5 只刷新前台网页，后台网页保持原文',
  {
    annotation: [
      ...pointNotes('M099', {
        'refresh/background': ['打开第一张网页', '在第二张网页按 F5', '切回第一张网页']
      }),
      {
        type: '场景',
        description: '先打开两张独立计数网页，刷新第二张后切回第一张核对请求和正文。'
      },
      { type: '前提', description: '两张网页使用不同回环端口，各自禁用缓存。' },
      { type: '环境', description: '本机工作树' },
      { type: '范围', description: '仅验内置浏览器标签间的定向 F5，未验系统快捷键或其他工作树。' }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    const proof = await evidence(page, info)
    try {
      await withRefreshPage(page, async (first) => {
        await proof.check(
          '打开第一张网页',
          '正文为文档 1，第一站收到一次请求。',
          first.web,
          async () => {
            await expect.poll(first.read).toBe('文档 1')
            expect(first.requests()).toBe(1)
            return '第一张网页显示文档 1，请求 1 次。'
          },
          [background]
        )
        const firstId = await first.web.evaluate((el) =>
          el.closest('[data-browser-overlay-tab-id]')?.getAttribute('data-browser-overlay-tab-id')
        )
        expect(firstId).toBeTruthy()
        await withRefreshPage(page, async (second) => {
          await proof.check(
            '在第二张网页按 F5',
            '第二张从文档 1 更新为文档 2，第一站请求次数不变。',
            second.web,
            async () => {
              await expect(first.web).toBeHidden()
              expect(second.url).not.toBe(first.url)
              expect(second.pageId).not.toBe(first.pageId)
              await expect.poll(second.read).toBe('文档 1')
              expect(second.requests()).toBe(1)
              await pressGuestKey(electronApp, second.web, second.url, 'F5')
              await expect.poll(second.read).toBe('文档 2')
              await observeDelayedReloads()
              expect(second.requests()).toBe(2)
              expect(first.requests()).toBe(1)
              return `第二张显示${await second.read()}，两站请求分别为 1、2 次。`
            },
            [background]
          )
          await proof.check(
            '切回第一张网页',
            '第一张仍显示文档 1，第一站只有最初一次请求。',
            first.web,
            async () => {
              await page.locator(`[data-tab-id="${firstId}"]`).click()
              await expect(second.web).toBeHidden()
              await expect.poll(first.read).toBe('文档 1')
              expect(first.requests()).toBe(1)
              expect(second.requests()).toBe(2)
              return `原网页仍显示${await first.read()}，请求共 ${first.requests()} 次。`
            },
            [background]
          )
        })
      })
    } finally {
      await proof.close()
    }
  }
)
