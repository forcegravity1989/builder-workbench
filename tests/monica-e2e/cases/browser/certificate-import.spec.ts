import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { projectTest as test } from '../../support/project-links'
import { openSite } from '../../support/certificate-site'
import { evidence } from '../../support/evidence'
import { notes } from '../../support/version-projects'
import {
  entries,
  fingerprint,
  trustedSettings,
  verifyChains,
  withCertificateSite
} from './certificate-probes'
import { leafA, leafB, rootA } from './certificate-chains'

for (const ca of [false, true]) {
  const kind = ca ? 'ca' : 'site'
  const label = ca ? 'CA' : '站点'
  const pem = ca ? rootA : leafA
  const condition = `importCert/${kind}`
  const ids = [`M100/${condition}`]
  const before = '导入前访问甲站'
  const add = `在浏览器设置导入甲站的${label}证书`
  const duplicate = '再次导入同一张证书'
  const invalid = '选择内容无效的证书文件'
  const allow = '重新访问甲站'
  const block = '访问另一家 CA 签发的乙站'
  const duplicateIds = ['M100/importCert/duplicate']
  const invalidIds = ['M100/importCert/invalid']
  test(
    `M100-${ca ? '06' : '05'} · 导入${label}证书后只放行甲站${ca ? '' : '，重复和无效导入不改变列表'}`,
    notes(
      'M100',
      {
        [condition]: [before, add, allow, block],
        ...(!ca
          ? { 'importCert/duplicate': [add, duplicate], 'importCert/invalid': [add, invalid] }
          : {})
      },
      '从设置导入文件，核对证书指纹，再分别打开两个回环站点。',
      '同一 IP 的两个端口各有一张有效证书，不同 CA 签发，浏览器尚未保存信任。',
      '用隔离进程的文件选择器返回临时文件路径，实际解析、列表、提示和网页访问走应用。未验系统选文件窗口。'
    ),
    async ({ workbenchPage: page, electronApp, projects }, info) => {
      verifyChains()
      const proof = await evidence(page, info)
      try {
        await withCertificateSite(leafA, async (first) =>
          withCertificateSite(leafB, async (other) => {
            expect(await entries(page)).toEqual([])
            const original = await openSite(page, first.url)
            await proof.check(
              before,
              '显示甲站证书和确认按钮，正文请求为零。',
              original.summary,
              async () => {
                await expect(original.summary).toContainText(fingerprint(leafA))
                await expect(original.button(false)).toBeVisible()
                expect(first.count()).toBe(0)
                return '甲站证书指纹匹配，正文请求 0 次。'
              },
              ids
            )
            await original.close()
            const settings = await trustedSettings(page)
            await expect(page.getByTestId('browser-trusted-certificates-empty')).toBeVisible()
            const selected = path.join(projects.B, 'selected.pem')
            const bad = path.join(projects.B, 'invalid.crt')
            writeFileSync(selected, pem)
            writeFileSync(bad, 'invalid test document')
            async function choose(file: string, message: RegExp) {
              const picker = await electronApp.evaluateHandle(({ dialog }, file) => {
                const original = dialog.showOpenDialog
                let calls = 0
                dialog.showOpenDialog = async () => {
                  calls++
                  return { canceled: false, filePaths: [file], bookmarks: [] }
                }
                return {
                  restore() {
                    dialog.showOpenDialog = original
                    return calls
                  }
                }
              }, file)
              let calls = 0
              try {
                await settings.add.click()
                await expect(settings.status).toHaveText(message)
              } finally {
                calls = await picker.evaluate((p) => p.restore())
                await picker.dispose()
              }
              expect(calls).toBe(1)
              await expect(settings.rows).toHaveCount(1)
              await expect(settings.rows).toContainText(fingerprint(pem))
              const list = await entries(page)
              expect(list).toHaveLength(1)
              expect(list[0]).toMatchObject({
                kind,
                source: 'imported',
                fingerprintSha256: fingerprint(pem).replaceAll(':', '').toLowerCase()
              })
              return list
            }
            let saved: Awaited<ReturnType<typeof entries>>
            await proof.check(
              add,
              `提示导入一张，列表中只有选定的${label}证书。`,
              settings.rows,
              async () => {
                saved = await choose(selected, /已导入 1 张证书|Imported 1 certificate/i)
                await expect(settings.rows).toContainText(
                  ca ? /CA 根证书|CA certificate/i : /站点证书|Site certificate/i
                )
                return `${await settings.status.innerText()}，指纹 ${fingerprint(pem)}。`
              },
              ca ? ids : [...ids, ...duplicateIds, ...invalidIds]
            )
            if (!ca) {
              await proof.check(
                duplicate,
                '提示已信任，列表只有原记录。',
                settings.status,
                async () => {
                  expect(await choose(selected, /已在信任列表中|already trusted/i)).toEqual(saved)
                  return `${await settings.status.innerText()}，仍是相同的一条记录。`
                },
                duplicateIds
              )
              await proof.check(
                invalid,
                '提示文件无效，原记录完整保留。',
                settings.status,
                async () => {
                  expect(await choose(bad, /无法从所选文件解析|Could not parse/i)).toEqual(saved)
                  await expect(settings.status).toHaveAttribute('role', 'alert')
                  return `${await settings.status.innerText()}，原证书未变化。`
                },
                invalidIds
              )
            }
            await settings.close()
            const allowed = await openSite(page, first.url)
            await proof.check(
              allow,
              '甲站直接显示第一次请求的正文。',
              allowed.guest,
              async () => {
                const title = await allowed.read(1)
                expect(first.count()).toBe(1)
                return title
              },
              ids
            )
            await allowed.close()
            const denied = await openSite(page, other.url)
            await proof.check(
              block,
              '显示乙站的独立证书，尚未请求乙站正文。',
              denied.summary,
              async () => {
                await expect(denied.summary).toContainText(fingerprint(leafB))
                await expect(denied.button(false)).toBeVisible()
                expect(other.count()).toBe(0)
                return '乙站指纹匹配，正文请求 0 次。'
              },
              ids
            )
            await denied.close()
          })
        )
      } finally {
        await proof.close()
      }
    }
  )
}
