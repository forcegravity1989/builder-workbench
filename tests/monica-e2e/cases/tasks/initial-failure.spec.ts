import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectLinks } from '../../support/project-links'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { pointNotes } from '../../support/point-notes'

const test = taskTest()
const open = '首次进入任务页，展开项目 A 的错误详情'
const recover = '恢复连接后点击刷新'
const reviews = '连接恢复后混选两仓，搜索评审 needle'
const ids = ['M072/failure/error']
test(
  'M072-02 · GitHub 首次失败提示排查方法，恢复后跨项目搜索评审',
  {
    annotation: [
      ...pointNotes('M072', { 'failure/error': [open, recover], 'mixed/reviews': reviews }),
      {
        type: '场景',
        description: '当前项目首次载入即超时，没有可沿用的任务，恢复后混搜同号评审。'
      },
      { type: '环境', description: '双项目' },
      {
        type: '前提',
        description: '全新任务缓存，隔离主进程为 GitHub A 返回带命令参数的超时错误。'
      },
      { type: '范围', description: '核对任务页提示、详情脱敏和两平台评审检索，不连接真实服务。' }
    ]
  },
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const { repoIds } = await projectLinks(page, projects)
    const service = await taskSources(electronApp, repoIds)
    const proof = await evidence(page, info)
    const warning = page.getByRole('alert').filter({ hasText: 'project-A' })
    const row = page.getByRole('heading', { name: 'needle GitHub A 1', exact: true })
    const refresh = page
      .locator('[data-contextual-tour-target="tasks-search-presets"]')
      .getByRole('button', { name: /^(刷新 GitHub 工作|Refresh GitHub work)$/ })
    try {
      await proof.check(
        open,
        '显示 A 的连接故障、网络和代理建议，详情可见超时原因，无敏感参数或缓存提示。',
        warning,
        async () => {
          await service.evaluate((s) => {
            s.githubOffline = true
          })
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(warning).toContainText(/无法连接 GitHub|Cannot reach GitHub/)
          await expect(warning).toContainText(/检查网络和代理|Check your network and proxy/)
          await warning.locator('summary').click()
          await expect(warning.locator('pre')).toBeVisible()
          await expect(warning.locator('pre')).toContainText('ETIMEDOUT fixture-A')
          await expect(warning).not.toContainText(
            /fixture-hidden-argument|正在显示缓存数据|Showing cached data/
          )
          await expect(page.getByRole('heading', { name: /needle GitHub A/ })).toHaveCount(0)
          expect((await service.jsonValue()).github.some((r) => r.revision === 0)).toBe(true)
          return warning.innerText()
        },
        ids
      )
      await proof.check(
        recover,
        '项目 A 重新请求成功，显示新议题并清除提示。',
        row,
        async () => {
          await service.evaluate((s) => {
            s.githubOffline = false
            s.revision = 1
          })
          await refresh.click()
          await expect(row).toBeVisible()
          await expect(warning).toHaveCount(0)
          expect((await service.jsonValue()).github.some((r) => r.revision === 1)).toBe(true)
          return row.innerText()
        },
        ids
      )
      // A successful issue search does not establish PR/MR routing. The existing provider
      // fixture always returns issues for GitHub, so supply PRs only for an actual PR query.
      const calls = await electronApp.evaluateHandle(({ ipcMain }, repo) => {
        const queries: string[] = []
        const source = { host: 'github.com', owner: 'monica-fixture', repo: 'project-A' }
        ipcMain.removeHandler('gh:listWorkItems')
        ipcMain.handle('gh:listWorkItems', (_event, args: { repoId: string; query?: string }) => {
          if (args.repoId !== repo) {
            throw new Error('评审请求指向错误项目')
          }
          const query = args.query ?? ''
          queries.push(query)
          if (queries.length > 24) {
            return new Promise<never>(() => {})
          }
          const match = /\bis:pr\b/.test(query) && /\bneedle\b/.test(query)
          return {
            items: [
              {
                id: match ? 'pr-31' : 'issue-31',
                type: match ? 'pr' : 'issue',
                number: 31,
                title: match ? 'needle GitHub A PR' : 'needle GitHub A 1',
                state: 'open',
                url: match
                  ? 'https://github.com/monica-fixture/project-A/pull/31'
                  : 'https://github.com/monica-fixture/project-A/issues/31',
                author: null,
                labels: [],
                updatedAt: new Date().toISOString()
              }
            ],
            sources: {
              issues: source,
              prs: source,
              originCandidate: source,
              upstreamCandidate: null
            }
          }
        })
        return queries
      }, repoIds.A)
      try {
        const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
        const picker = filters.getByRole('combobox', { name: /^(项目|Projects)$/ })
        const pr = page.getByRole('heading', { name: 'needle GitHub A PR', exact: true })
        const mr = page.getByRole('heading', { name: 'needle CodeHub B MR 2', exact: true })
        await proof.check(
          reviews,
          'GitHub 收到评审查询，CodeHub 收到合并请求查询，两仓同号评审一起显示，议题消失。',
          mr,
          async () => {
            if (!/所有项目|All projects/.test(await picker.innerText())) {
              await picker.click()
              const menu = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
              await menu.getByRole('button', { name: /^(所有项目|All projects)$/ }).click()
              if ((await picker.getAttribute('aria-expanded')) === 'true') {
                await page.keyboard.press('Escape')
              }
            }
            await expect(picker).toContainText(/所有项目|All projects/)
            const oldCodeHub = page.getByRole('heading', { name: /^needle CodeHub B Issue / })
            await expect(row).toBeVisible()
            await expect(oldCodeHub).toBeVisible()
            await service.evaluate((s) => {
              s.revision = 2
            })
            const search = filters.locator('[data-github-items-search-input]')
            await search.fill('is:pr is:open needle')
            await search.press('Enter')
            await expect(pr).toBeVisible()
            await expect(mr).toBeVisible()
            await expect(row).toHaveCount(0)
            await expect(oldCodeHub).toHaveCount(0)
            await expect(refresh).toBeEnabled()
            const queries = await calls.jsonValue()
            expect(queries.length).toBeLessThanOrEqual(24)
            expect(queries.some((q) => /\bis:pr\b/.test(q) && /\bneedle\b/.test(q))).toBe(true)
            expect((await service.jsonValue()).codehub).toContainEqual({
              revision: 2,
              kind: 'mr',
              search: 'needle',
              labels: []
            })
            return [await pr.innerText(), await mr.innerText()].join('，')
          },
          ['M072/mixed/reviews']
        )
      } finally {
        await calls.dispose()
      }
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)
