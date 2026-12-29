import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { prepareWorktree } from '../../support/card'
import { previewPlacement } from '../../support/browser-placement'
import { evidence } from '../../support/evidence'
import { git, versionTest, notes, plan } from '../../support/version-projects'

const version = 'v8.7'
const branch = `bw/${version}/acceptance`
const material = `.bw/planning/${version}`
const location = `${material}/acceptance-evidence.html`
const test = versionTest((repo) => {
  plan(repo, version)
  const commit = git(repo, 'rev-parse', 'HEAD')
  const checkout = `${repo}-acceptance`
  git(repo, 'worktree', 'add', '-b', branch, checkout, 'main')
  const raw = readFileSync(path.join(checkout, material, 'data.json'))
  const candidateRef = { repository: 'project-A', version, commit }
  const doc = {
    schema_version: 3,
    version,
    cycleId: 'acceptance-preview',
    planRef: {
      kind: 'committed',
      version,
      cycleId: `test-${version}`,
      sourceCommit: commit,
      revision: `sha256:${createHash('sha256').update(raw).digest('hex')}`
    },
    candidateRef,
    preparedArtifacts: [
      {
        artifactId: 'preview',
        kind: 'verification',
        location,
        candidateRef,
        generatedAt: new Date().toISOString()
      }
    ],
    results: [{ goalId: 'manual', readings: [], note: '', nextStep: '' }]
  }
  writeFileSync(path.join(checkout, material, 'acceptance.json'), JSON.stringify(doc))
  writeFileSync(
    path.join(checkout, location),
    `<meta charset="utf-8"><h1>验收报告 ${randomUUID().slice(0, 8)}</h1>`
  )
  git(checkout, 'add', '-f', location, `${material}/acceptance.json`)
  git(checkout, 'commit', '-m', 'Record evidence on the acceptance branch')
  writeFileSync(path.join(repo, location), '<meta charset="utf-8"><h1>主工作树旧稿</h1>')
}, 2)

for (const [id, mode, key, start, result] of [
  ['20', 'current', 'current/report', '单窗格，当前窗格展示', '原窗格的新标签'],
  ['21', 'split', 'split/reportNew', '单窗格，分屏展示', '新建右窗格'],
  ['22', 'reuse', 'split/reportReuse', '分屏展示，右侧已有空窗格', '已有右窗格'],
  [
    '23',
    'occupied',
    'split/reportOccupied',
    '分屏展示，右侧已有另一个终端',
    '原有右窗格，保留原终端'
  ],
  ['24', 'empty', 'split/reportEmpty', '分屏展示，当前选中空白右窗格', '当前空白窗格']
] as const) {
  const first = '查看版本验收的验收准备区'
  const open = '点击已生成的验收证据报告'
  const back = '切回验收工作树原终端'
  const ids = [`M096/${key}`]
  test(
    `M096-${id} · 从验收准备打开证据报告，落在${result}`,
    notes(
      'M096',
      { [key]: mode === 'current' ? [first, open, back] : [first, open] },
      '从已登记的版本验收材料打开本地报告，核对工作树、窗格和报告正文。',
      `有提交的计划及独立的验收工作树，主树同名文件为旧稿。${start}。`,
      '仅验本机版面和已登记的 HTML 报告。不含报告生成、远端材料和外部网址。'
    ),
    async ({ workbenchPage: page, projects }, info) => {
      const tree = await prepareWorktree(page, projects.A, '版本验收材料', branch)
      const markup = readFileSync(path.join(tree.dir, location), 'utf8')
      const heading = markup.match(/<h1>([^<]+)<\/h1>/)?.[1]
      if (!heading) {
        throw new Error('验收报告没有标题')
      }
      expect(readFileSync(path.join(projects.A, location), 'utf8')).not.toBe(markup)
      await tree.card.click()
      await expect(tree.card).toHaveAttribute('aria-current', 'page')
      await ensureTerminalVisible(page)
      await page.evaluate(
        async ({ id, version }) => {
          const s = window.__store!.getState()
          s.markContextualToursSeen(['workbench-acceptance', 'workbench-versions'])
          const result = await s.updateWorktreeMeta(
            id,
            { workbenchVersionBinding: { schema: 1, version, workflow: 'acceptance' } },
            { executionHostId: s.getKnownWorktreeById(id)?.hostId ?? 'local' }
          )
          if (!result.ok) {
            throw new Error(result.error)
          }
        },
        { id: tree.id, version }
      )
      const report = page.getByTitle('打开本版验收证据报告', { exact: true })
      const proof = await evidence(page, info)
      try {
        await expect(report).toBeVisible({ timeout: 30000 })
        const check = await previewPlacement(page, mode)
        await proof.check(
          first,
          `${start}，${version} 验收准备显示已生成的报告。`,
          report,
          async () => {
            await expect(page.locator('.acc-version-bound')).toHaveText(version)
            await expect(report).toContainText('已生成')
            await expect(report).toBeEnabled()
            expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(
              tree.id
            )
            expect(tree.read()).toEqual(tree.before)
            return `${version} 已生成验收报告。${await check.prepare()}`
          },
          ids
        )
        await proof.check(
          open,
          `报告打开在${result}，正文为「${heading}」，原工作树未变。`,
          check.web,
          async () => {
            const actual = await check.open(heading, () => report.click())
            expect(tree.read()).toEqual(tree.before)
            return actual
          },
          ids
        )
        if (mode === 'current') {
          await proof.check(
            back,
            '原终端恢复显示，工作树相同。',
            check.originalTab,
            check.restore,
            ids
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}
