import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openSite } from '../../support/certificate-site'
import { evidence, FailedObservation } from '../../support/evidence'
import { projectTest as test } from '../../support/project-links'
import { notes } from '../../support/version-projects'
import { entries, verifyChains, withCertificateSite } from './certificate-probes'
import { expired, leafA, rootA } from './certificate-chains'

test.use({
  workbenchAppExtraArgs: [
    '--host-resolver-rules=MAP mismatch.test 127.0.0.1',
    '--proxy-bypass-list=mismatch.test'
  ]
})
const steps = [
  '访问名称和有效期正确的站点',
  '改用证书未包含的域名访问原站点',
  '访问同一 CA 签发的过期站点'
]
const ids = ['M100/confirm/error']
test(
  'M100-08 · 已导入 CA 后，域名不符或证书过期仍不可继续',
  notes(
    'M100',
    { 'confirm/error': steps },
    '在内置浏览器中先核对正常站点，再检查另一个域名和过期证书。',
    '只在隔离应用中导入测试 CA。正常站点与过期站点均使用回环地址，错误域名在该进程映射到回环。',
    '必须由浏览器报告相应名称或日期错误；仅签发机构错误无法证明本项。'
  ),
  async ({ workbenchPage: page, projects }, info) => {
    verifyChains()
    const file = path.join(projects.B, 'test-ca.pem')
    writeFileSync(file, rootA)
    const imported = await page.evaluate(
      (filePath) => window.api.browser.trustedCertificatesImport({ filePath }),
      file
    )
    expect(imported).toMatchObject({ ok: true, added: [{ kind: 'ca' }] })
    const initial = await entries(page)
    expect(initial).toHaveLength(1)
    const proof = await evidence(page, info)
    try {
      const failures: unknown[] = []
      async function reject(url: string, step: string, error: string, count: () => number) {
        const original = count()
        const site = await openSite(page, url)
        const panel = site.blocked.locator('..')
        try {
          await proof.check(
            step,
            `页面明确报告 ${error}，不提供继续和信任选项，正文请求不增加。`,
            panel,
            async () => {
              await expect(site.blocked).toBeVisible()
              await expect(panel).toContainText(/ERR_CERT_/)
              const actual = (await panel.innerText()).match(/ERR_CERT_[A-Z_0-9]+/)?.[0]
              if (actual !== error) {
                throw new FailedObservation(
                  `浏览器报告 ${actual ?? '未读到错误码'}，所需错误为 ${error}，不能证明该条件。`
                )
              }
              await expect(site.button(false)).toBeHidden()
              await expect(site.button(true)).toBeHidden()
              expect(count()).toBe(original)
              expect(await entries(page)).toEqual(initial)
              return `${actual}，未显示确认按钮，正文请求增量 0，信任列表未变。`
            },
            ids
          )
        } catch (failure) {
          // Keep the second observation independent even when Chromium prioritizes another error.
          failures.push(failure)
        } finally {
          await site.close()
        }
      }
      await withCertificateSite(leafA, async (valid) => {
        const positive = await openSite(page, valid.url)
        await proof.check(
          steps[0],
          '正常站点显示正文 1，无需额外确认。',
          positive.guest,
          async () => {
            const title = await positive.read(1)
            expect(valid.count()).toBe(1)
            return title
          },
          ids
        )
        await positive.close()
        await reject(
          valid.url.replace('127.0.0.1', 'mismatch.test'),
          steps[1],
          'ERR_CERT_COMMON_NAME_INVALID',
          valid.count
        )
      })
      await withCertificateSite(expired, async (bad) =>
        reject(bad.url, steps[2], 'ERR_CERT_DATE_INVALID', bad.count)
      )
      if (failures.length) {
        throw new AggregateError(failures, '证书错误核对未通过，分别见域名和有效期步骤')
      }
    } finally {
      await proof.close()
    }
  }
)
