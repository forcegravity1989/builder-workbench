import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import {
  test,
  prepare,
  enter,
  label,
  explanation,
  readExplanation,
  hostName
} from '../../support/read-only-pair'
const local = '关掉说明，切换到本机项目 B'
const back = '再切回刚才的只读工作区'
const first = '首次进入只读主机的工作区'
const narrow = '收起说明后缩窄窗口，悬停在截断的主机名上'
const restart = '重启访客应用，再进入原主机的同一工作区'
const reopen = '点击底栏只读标识回看说明'

test.use({ trace: 'off' })
test(
  'M089-01 · 初次进入只读工作区自动说明，缩窄窗口仍可辨认权限，重启后按需回看',
  {
    annotation: [
      ...pointNotes('M089', {
        'explain/first': first,
        'status/narrow': narrow,
        'explain/restart': restart,
        'explain/reopen': reopen,
        'explain/switch': [local, back]
      }),
      {
        type: '场景',
        description:
          '访客首次进入远端工作区，收起说明，缩窄窗口，重启后再点只读标识，切到本机再返回。'
      },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 两份独立临时配置。仅本机只读链接，主机已接入团队项目，访客未看过说明。'
      },
      {
        type: '范围',
        description:
          '只验本机配对的只读说明和标识。悬停核对原生提示标题，未验系统浮窗像素、物理双机、团队身份或在线改权。'
      }
    ]
  },
  async ({ pair, projects, workbenchPage: page }, info) => {
    const target = await prepare(pair, projects.A)
    const proof = await evidence(page, info)
    let original = ''
    try {
      await proof.check(
        first,
        '底栏显示该主机和只读标识，自动说明可查看内容、禁止操作及申请完全访问的方法。',
        explanation(page),
        async () => {
          original = await enter(pair, target)
          return `两端确认同一只读授权，首次自动显示说明。${await readExplanation(page)}`
        },
        ['M089/explain/first']
      )
      await proof.check(
        narrow,
        '长主机名截断，悬停标题是原主机全名，旁边只读标识完整可见。',
        label(page),
        async () => {
          await page.keyboard.press('Escape')
          await expect(explanation(page)).toBeHidden()
          const width = await page.evaluate(() => innerWidth)
          await page.setViewportSize({ width: Math.min(800, width - 100), height: 720 })
          const name = label(page).locator('span')
          await name.hover()
          await expect(name).toHaveAttribute('title', hostName)
          expect(
            await name.evaluate(
              (e) =>
                e.clientWidth > 0 &&
                e.scrollWidth > e.clientWidth &&
                getComputedStyle(e).textOverflow === 'ellipsis'
            )
          ).toBe(true)
          const button = label(page).getByRole('button')
          await expect(button).toBeInViewport({ ratio: 1 })
          await expect(button).toHaveText(/^(只读|Read-only)$/)
          expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
          const now = await page.evaluate(() => innerWidth)
          expect(now).toBeLessThan(width)
          return `窗口从 ${width} 缩至 ${now} 像素，主机名截断，悬停标题为「${await name.getAttribute('title')}」，权限「${await button.innerText()}」未截断。`
        },
        ['M089/status/narrow']
      )
    } finally {
      await proof.close()
    }
    const before = pair.guest.pid
    const next = await pair.guest.restart()
    const after = await evidence(next, info)
    try {
      await after.check(
        restart,
        '同配置新进程恢复同一主机和工作区，只读标识出现后说明保持收起。',
        label(next),
        async () => {
          const existing = await next.evaluate(async () =>
            (await window.api.runtimeEnvironments.list()).map((e) => e.id)
          )
          expect(existing.length === 1 && existing[0] === target.environmentId).toBe(true)
          const env = await selectPairedRuntimeEnvironment(next, {
            name: hostName,
            pairingUrl: '',
            reusedProfile: true
          })
          expect(env === target.environmentId).toBe(true)
          expect((await enter(pair, target)) === original).toBe(true)
          await next.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              )
          )
          await expect(label(next).getByRole('button')).toHaveAttribute('aria-expanded', 'false')
          await expect(explanation(next)).toBeHidden()
          return `访客进程从 ${before} 变为 ${pair.guest.pid}，原主机、授权和工作树一致，只读标识处于收起状态。`
        },
        ['M089/explain/restart']
      )
      await after.check(
        reopen,
        '再次显示只读限制及向主机持有人申请完全访问的方法。',
        explanation(next),
        async () => {
          await label(next).getByRole('button').click()
          return await readExplanation(next)
        },
        ['M089/explain/reopen']
      )
      await after.check(
        local,
        '本机工作区已激活，底部不再显示刚才那台主机的只读标识。',
        next.locator('[data-orca-status-bar]'),
        async () => {
          await next.keyboard.press('Escape')
          await expect(explanation(next)).toBeHidden()
          const repoId = await next.evaluate(async (dir) => {
            const result = await window.api.repos.add({ path: dir })
            if ('error' in result) {
              throw new Error('未接入本机对照项目')
            }
            return result.repo.id
          }, projects.B)
          await expect
            .poll(() =>
              next.evaluate(async (id) => {
                const store = window.__store!
                await store
                  .getState()
                  .fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
                await store.getState().fetchWorktrees(id)
                return store
                  .getState()
                  .worktreesByRepo[id]?.some(
                    (w) => w.isMainWorktree && (w.hostId ?? 'local') === 'local'
                  )
              }, repoId)
            )
            .toBe(true)
          const tree = await next.evaluate((id) => {
            const state = window.__store!.getState()
            const main = state.worktreesByRepo[id]?.find((w) => w.isMainWorktree)
            if (!main || (main.hostId ?? 'local') !== 'local') {
              throw new Error('没有定位到本机工作区')
            }
            state.setActiveWorktree(main.id, 'local')
            return main.id
          }, repoId)
          expect(tree).not.toBe(original)
          await expect
            .poll(() => next.evaluate(() => window.__store!.getState().activeWorktreeId))
            .toBe(tree)
          await expect(label(next)).toHaveCount(0)
          await expect(next.locator('[data-orca-status-bar]')).toBeVisible()
          return '当前是本机项目 B，原主机的只读标识已消失。'
        },
        ['M089/explain/switch']
      )
      await after.check(
        back,
        '仍为原只读工作区，说明不会再自动展开。',
        label(next),
        async () => {
          expect(await enter(pair, target)).toBe(original)
          await next.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              )
          )
          await expect(label(next).getByRole('button')).toHaveAttribute('aria-expanded', 'false')
          await expect(explanation(next)).toBeHidden()
          return '原主机和工作树已恢复，底部显示只读，说明保持收起。'
        },
        ['M089/explain/switch']
      )
    } finally {
      await after.close()
    }
  }
)
