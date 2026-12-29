import { X509Certificate } from 'node:crypto'
import { openSite } from '../../support/certificate-site'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { LOCAL_HTTPS_TEST_CERTIFICATE } from '../../../e2e/app-fixtures/local-https-test-certificate'
import { startLocalHttpsServer } from '../../../e2e/app-fixtures/local-https-test-server'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { evidence } from '../../support/evidence'
import { projectTest as base } from '../../support/project-links'
import { pointNotes } from '../../support/point-notes'
import { withRestart, type RestartShell } from '../../support/restart'

const test = base.extend<{ shell: RestartShell }>({
  shell: async ({ projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      await attachRepoAndOpenTerminal(shell.page, projects.A)
      await provideFixture(shell)
    })
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

for (const save of [false, true]) {
  const action = save ? '信任此证书' : '仍然继续'
  const point = save ? 'trust/saved' : 'confirm/restart'
  const revisit = '重启后选回原工作树并访问同一地址'
  const confirm = `选择${action}`
  test(
    `M100-${save ? '02' : '01'} · 选择${action}后重启${save ? '保留信任' : '恢复拦截'}`,
    {
      annotation: [
        ...pointNotes('M100', { 'trust/summary': '核对拦截页证书', [point]: [confirm, revisit] }),
        {
          type: '场景',
          description: `访问回环 HTTPS 地址，核对证书并选择${action}，重启后重访。`
        },
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: '独立配置，仓内回环服务在两次启动间保留相同端口和证书。' },
        {
          type: '范围',
          description: '只验回环地址、摘要和重启后的决定，不覆盖普通域名、导入、撤销和证书替换。'
        }
      ]
    },
    async ({ shell }, info) => {
      const server = await startLocalHttpsServer()
      try {
        const cert = new X509Certificate(LOCAL_HTTPS_TEST_CERTIFICATE)
        const original = await shell.page.evaluate(
          () => window.__store!.getState().activeWorktreeId
        )
        expect(original).toBeTruthy()
        const first = await openSite(shell.page, server.secureUrl)
        const proof = await evidence(shell.page, info)
        try {
          await proof.check(
            '核对拦截页证书',
            '主题、颁发者、有效期和 SHA-256 指纹与测试站点一致，正文未加载。',
            first.summary,
            async () => {
              const fields = first.summary.locator('dd')
              await expect(fields).toHaveCount(4)
              const cn = (s: string) => s.match(/(?:^|\n)CN=([^\n]+)/)?.[1]
              const dates = [cert.validFrom, cert.validTo]
                .map((d) => new Date(d).toISOString().slice(0, 10))
                .join(' ~ ')
              const actual = (await fields.allTextContents()).map((s) => s.trim())
              expect(actual).toEqual([
                cn(cert.subject),
                cn(cert.issuer),
                dates,
                cert.fingerprint256
              ])
              await expect(first.button(save)).toBeVisible()
              expect(server.documentRequestCount()).toBe(0)
              return actual.join('，')
            },
            ['M100/trust/summary']
          )
          await proof.check(
            confirm,
            '服务收到一次正文请求，网页标题对应本次请求。',
            first.guest,
            async () => {
              await first.button(save).click()
              const title = await first.read(1)
              expect(server.documentRequestCount()).toBe(1)
              return title
            },
            [`M100/${point}`]
          )
        } finally {
          await proof.close()
        }
        await first.close()
        const next = await shell.restart()
        // Reopen the original card when startup lands on the project wall. Never re-add the repo.
        const card = next
          .locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${original}"]`)
          .first()
        await expect(card).toBeVisible({ timeout: 30000 })
        await card.click()
        await expect
          .poll(() => next.evaluate(() => window.__store!.getState().activeWorktreeId))
          .toBe(original)
        const site = await openSite(next, server.secureUrl)
        const proof2 = await evidence(next, info)
        try {
          await proof2.check(
            revisit,
            save ? '同一证书直接载入第二次正文。' : '相同指纹再次显示，正文请求次数仍为一。',
            save ? site.guest : site.summary,
            async () => {
              if (save) {
                const title = await site.read(2)
                expect(server.documentRequestCount()).toBe(2)
                return title
              }
              await expect(site.summary).toContainText(cert.fingerprint256)
              await expect(site.button(false)).toBeVisible()
              expect(server.documentRequestCount()).toBe(1)
              return `重新拦截，指纹 ${
                cert.fingerprint256
              }，正文请求 ${server.documentRequestCount()}`
            },
            [`M100/${point}`]
          )
        } finally {
          await proof2.close()
        }
        await site.close()
      } finally {
        await server.close()
      }
    }
  )
}
