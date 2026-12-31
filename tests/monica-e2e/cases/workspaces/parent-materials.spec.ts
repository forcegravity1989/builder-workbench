import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { taskTest } from '../../support/task-sources'
import { notes } from '../../support/version-projects'

const test = taskTest()
const save = '从父目录导入 A、B，为本机项目归档名片和里程碑后查看项目墙'
const scan = '在原项目的仓库与文件夹设置中重新扫描父目录'
const open = '返回原墙卡，点击项目总览并展开项目名片'
const milestone = '点击总览中已保存的里程碑，查看日期和成果'
const keys = ['M217/scan/materials']

test(
  'M217-02 · 重扫父目录后，从原墙卡仍能读到已归档的名片和里程碑',
  notes(
    'M217',
    { 'scan/materials': [save, scan, open, milestone] },
    '在本机多仓项目归档两份不同资料，重扫后核对原卡片、名片正文和里程碑详情。',
    '隔离的父目录中有 A 和 B，使用本机导入与归档接口准备数据，外部服务断开。',
    '检查本地资料和墙卡到总览的路径，不验证编辑器提交、团队发布或多机冲突。',
    true
  ),
  async ({ workbenchPage: page, projects }, info) => {
    const parentPath = path.dirname(projects.A)
    const name = '手册交付台'
    const brief = '汇总接口示例和维护手册'
    const outcome = '完成首版资料交接'
    const date = new Date().toISOString().slice(0, 10)
    const charter = `name = "${name}"\nbrief = "${brief}"\nowner = "测试团队"\n`
    const material = JSON.stringify({
      schema_version: 4,
      features: [],
      milestones: [{ id: 'manual', date, outcome }]
    })
    const result = await page.evaluate(
      ({ parentPath, projects }) =>
        window.__store!.getState().importNestedRepos({
          parentPath,
          projectPaths: [projects.A, projects.B],
          groupName: 'Manual',
          mode: 'project',
          runtimeEnvironmentId: null
        }),
      { parentPath, projects }
    )
    expect(result).toMatchObject({ importedCount: 1, failedCount: 0 })
    const identity = () =>
      page.evaluate(async () => {
        const repos = await window.api.repos.list()
        const folder = repos.find((r) => r.kind === 'folder' && r.displayName === 'Manual')
        const s = window.__store!.getState()
        const setup = s.projectHostSetups.find((item) => item.repoId === folder?.id)
        const project = (await window.api.projects.list()).find((p) => p.id === setup?.projectId)
        if (!folder || !project?.members) {
          return null
        }
        return {
          anchorId: folder.id,
          project: project.id,
          members: project.members
            .filter((m) => m.kind === 'git')
            .map((m) => m.id)
            .sort()
        }
      })
    await expect.poll(identity).toMatchObject({ members: [expect.any(String), expect.any(String)] })
    const before = (await identity())!
    const { anchorId } = before
    const read = () =>
      page.evaluate(async (anchorId) => {
        const data = await window.api.teamCollaboration.projectMaterial({
          action: 'peek',
          anchorId
        })
        if (!data) {
          throw new Error('缺少原项目本机资料')
        }
        return {
          head: data.head,
          charter: data.files['.bw/project.toml'],
          milestones: data.files['.bw/milestones.json']
        }
      }, anchorId)
    const wall = page.getByRole('button', { name: '项目墙', exact: true })
    const card = page.locator('[data-workbench-project-key]').filter({ hasText: name })
    const proof = await evidence(page, info)
    let saved: Awaited<ReturnType<typeof read>>
    let key: string
    try {
      await proof.check(
        save,
        '本机读回两份资料，项目墙仅有一张采用名片名的卡片。',
        card,
        async () => {
          await page.evaluate(
            async ({ anchorId, charter, material }) => {
              const api = window.api.teamCollaboration
              await api.projectMaterial({ action: 'ensure', anchorId })
              await window
                .__store!.getState()
                .fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
              for (const workflow of ['charter', 'milestones'] as const) {
                const draft = await api.projectMaterial({ action: 'prepare', workflow, anchorId })
                if (!draft || draft.prepared?.steps.some((step) => step.state === 'failed')) {
                  throw new Error('本机资料准备失败')
                }
                const result = await api.projectMaterial({
                  action: 'archive',
                  workflow,
                  anchorId,
                  raw: workflow === 'charter' ? charter : material,
                  expectedHead: draft.head,
                  expectedRevision: draft.draft?.revision ?? null
                })
                if (!result || result.warning || result.head === draft.head) {
                  throw new Error('本机资料未完整归档')
                }
              }
              window.__store!.getState().markContextualToursSeen(['workbench-overview'])
            },
            { anchorId, charter, material }
          )
          saved = await read()
          expect(saved).toMatchObject({ charter, milestones: material })
          await wall.click()
          await expect(card).toBeInViewport()
          key = (await card.getAttribute('data-workbench-project-key'))!
          expect(key).toBeTruthy()
          return `本机资料提交 ${saved.head.slice(0, 10)}，项目墙显示「${name}」。`
        },
        keys
      )
      const sectionName = /仓库与文件夹|Repositories & folders/i
      const section = page.getByRole('heading', { name: sectionName, level: 3 }).locator('../../..')
      await proof.check(
        scan,
        '提示没有新仓库，父项目、两个成员编号与资料提交不变。',
        section,
        async () => {
          await page.evaluate((repoId) => {
            const s = window.__store!.getState()
            s.openSettingsTarget({ pane: 'repo', repoId, hostId: 'local' })
            s.openSettingsPage()
          }, anchorId)
          await page.getByRole('button', { name: sectionName }).click()
          await section.getByRole('button', { name: /^(添加|Add)$/i }).click()
          await page
            .getByRole('menuitem', { name: /扫描文件夹中的仓库|Scan folder for repositories/i })
            .click()
          await expect(
            page.getByText(/^(未在文件夹中发现新仓库|No new repositories found in folder)$/i)
          ).toBeVisible()
          expect(await identity()).toEqual(before)
          expect(await read()).toEqual(saved)
          return `原项目仍有 ${before.members.length} 个成员，提交仍为 ${saved.head.slice(0, 10)}，两份原文一致。`
        },
        keys
      )
      const detail = page.locator('#project-card')
      await proof.check(
        open,
        '原墙卡进入名片，显示手册交付台及已保存的项目简介。',
        detail,
        async () => {
          await page
            .locator('[data-settings-sidebar]')
            .getByRole('button', { name: /^(返回应用|Back to app)$/i })
            .click()
          if (!(await card.isVisible())) {
            await wall.click()
          }
          await expect(card).toHaveAttribute('data-workbench-project-key', key)
          await card.locator('[data-workbench-open-overview]').click()
          await expect(detail.locator('.card-title')).toHaveText(name)
          await detail.getByTitle('展开项目名片').click()
          await expect(detail.getByText(brief, { exact: true })).toBeInViewport()
          return await detail.innerText()
        },
        keys
      )
      const popover = page.locator('[aria-label="里程碑详情"]')
      await proof.check(
        milestone,
        '里程碑日期和成果均与归档一致。',
        popover,
        async () => {
          const flag = page.getByRole('button', { name: `${date} ${outcome}`, exact: true })
          await flag.click()
          await expect(popover.getByText(date, { exact: true })).toBeVisible()
          await expect(popover.getByText(outcome, { exact: true })).toBeVisible()
          expect(await read()).toEqual(saved)
          return `里程碑「${await flag.getAttribute('aria-label')}」，详情为「${await popover.innerText()}」。`
        },
        keys
      )
    } finally {
      await proof.close()
    }
  }
)
