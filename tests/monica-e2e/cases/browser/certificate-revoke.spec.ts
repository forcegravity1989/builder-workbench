import { writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { openSite } from '../../support/certificate-site'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { notes } from '../../support/version-projects'
import { withRestart, type RestartShell } from '../../support/restart'
import {
  entries,
  fingerprint,
  trustedSettings,
  verifyChains,
  withCertificateSite
} from './certificate-probes'
import { leafA, leafB, rootA } from './certificate-chains'

const test = projectTest.extend<{ shell: RestartShell }>({
  shell: async ({ projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      await attachRepoAndOpenTerminal(shell.page, projects.A)
      await provideFixture(shell)
    })
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

for (const ca of [false, true]) {
  const label = ca ? 'CA' : '站点'
  const pem = ca ? rootA : leafA
  const condition = ca ? 'revoke/ca' : 'revoke/site'
  const ids = [`M100/${condition}`]
  const steps = [
    '打开已信任的乙站',
    ca ? '打开由已导入 CA 签发的甲站' : '直接访问甲站并选择信任此证书',
    `在设置撤销甲站的${label}证书`,
    '立即重访甲站',
    '重新打开乙站',
    '重启后重访甲站',
    '重启后再次打开乙站'
  ]
  test(
    `M100-${ca ? '10' : '09'} · 撤销${label}证书后立即拦截甲站，重启仍拦截且乙站不受影响`,
    notes(
      'M100',
      { [condition]: steps },
      '检查两个站点均可访问，仅撤销甲站所依赖的信任，立即重访两个站点，再正常退出重启核对。',
      `本机两个端口有不同 CA 签发的证书，内置浏览器已导入乙站证书${ca ? '和甲站的 CA' : ''}。`,
      '仅验同机正常重启后的新请求，不验未关闭的长连接、系统信任或强退恢复。'
    ),
    async ({ shell, projects }, info) => {
      verifyChains()
      const page = shell.page
      const tree = await page.evaluate(() => window.__store!.getState().activeWorktreeId)
      expect(tree).toBeTruthy()
      expect(await entries(page)).toEqual([])
      const file = path.join(projects.B, 'initial.pem')
      writeFileSync(file, ca ? `${leafB}\n${rootA}` : leafB)
      const imported = await page.evaluate(
        (filePath) => window.api.browser.trustedCertificatesImport({ filePath }),
        file
      )
      expect(imported.ok).toBe(true)
      const initial = await entries(page)
      expect(initial).toHaveLength(ca ? 2 : 1)
      const keep = initial.find(
        (entry) => entry.fingerprintSha256 === fingerprint(leafB).replaceAll(':', '').toLowerCase()
      )
      expect(keep).toMatchObject({ kind: 'site', source: 'imported' })
      await withCertificateSite(leafA, async (first) =>
        withCertificateSite(leafB, async (other) => {
          async function allowed(p: Page, proof: Awaited<ReturnType<typeof evidence>>, n: number) {
            const site = await openSite(p, other.url)
            await proof.check(
              steps[n === 1 ? 0 : n === 2 ? 4 : 6],
              `乙站正常显示第 ${n} 次请求，独立信任记录仍在。`,
              site.guest,
              async () => {
                const title = await site.read(n)
                expect(other.count()).toBe(n)
                expect(await entries(p)).toContainEqual(keep)
                return `乙站 ${title}，原证书记录保持不变。`
              },
              ids
            )
            await site.close()
          }
          async function blocked(
            p: Page,
            proof: Awaited<ReturnType<typeof evidence>>,
            restart: boolean
          ) {
            const site = await openSite(p, first.url)
            const panel = site.blocked.locator('..')
            await proof.check(
              steps[restart ? 5 : 3],
              '甲站再次被拦截，正文请求仍只有一次，列表只保留乙站。',
              panel,
              async () => {
                await expect(site.blocked).toBeVisible()
                await expect(panel).toContainText('ERR_CERT_AUTHORITY_INVALID')
                expect(first.count()).toBe(1)
                expect(await entries(p)).toEqual([keep])
                return `甲站显示「${await site.blocked.innerText()}」，错误码 ERR_CERT_AUTHORITY_INVALID，正文共 1 次，列表仅乙站。`
              },
              ids
            )
            await site.close()
          }
          const proof = await evidence(page, info)
          try {
            await allowed(page, proof, 1)
            const site = await openSite(page, first.url)
            await proof.check(
              steps[1],
              '甲站可读取正文，能独立读回两项信任。',
              site.guest,
              async () => {
                if (!ca) {
                  await expect(site.summary).toContainText(fingerprint(leafA))
                  expect(first.count()).toBe(0)
                  await site.button(true).click()
                }
                const title = await site.read(1)
                expect(first.count()).toBe(1)
                const records = await entries(page)
                expect(records).toHaveLength(2)
                expect(records).toContainEqual(
                  expect.objectContaining({
                    fingerprintSha256: fingerprint(pem).replaceAll(':', '').toLowerCase(),
                    kind: ca ? 'ca' : 'site',
                    source: ca ? 'imported' : 'interstitial'
                  })
                )
                return `甲站 ${title}，信任列表包含甲、乙各一项。`
              },
              ids
            )
            await site.close()
            const settings = await trustedSettings(page)
            await proof.check(
              steps[2],
              '设置中的两项变为一项，仅保留乙站证书。',
              settings.rows,
              async () => {
                await expect(settings.rows).toHaveCount(2)
                const target = settings.rows.filter({ hasText: fingerprint(pem) })
                await target.getByTestId('browser-trusted-certificate-revoke').click()
                await expect(target).toHaveCount(0)
                await expect(settings.rows).toHaveCount(1)
                await expect(settings.rows).toContainText(fingerprint(leafB))
                expect(await entries(page)).toEqual([keep])
                return `列表只保留乙站，指纹 ${fingerprint(leafB)}。`
              },
              ids
            )
            await settings.close()
            await blocked(page, proof, false)
            await allowed(page, proof, 2)
          } finally {
            await proof.close()
          }
          const next = await shell.restart()
          const card = next
            .locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${tree}"]`)
            .first()
          await expect(card).toBeVisible({ timeout: 30000 })
          await card.click()
          await expect
            .poll(() => next.evaluate(() => window.__store!.getState().activeWorktreeId))
            .toBe(tree)
          const restored = await evidence(next, info)
          try {
            await blocked(next, restored, true)
            await allowed(next, restored, 3)
          } finally {
            await restored.close()
          }
        })
      )
    }
  )
}
