import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { projectPrefix } from '../../../../src/shared/workbench/team-project'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { mutateStoppedProfileState } from '../../../layout-owner-e2e/helpers/persisted-profile-state'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { git, plan } from '../../support/version-projects'

const action = '访客完全授权连接后打开项目墙，核对团队分区和两条父目录登记'

async function register(host: LocalDesktop, materials: string, name: string, version: string) {
  const root = dirname(materials)
  const parentPath = join(root, name)
  const projectPaths = ['ui', 'core'].map((part) => join(parentPath, part))
  for (const folder of projectPaths) {
    git(root, 'init', '--initial-branch=main', folder)
    git(folder, 'commit', '--allow-empty', '-m', 'Test project')
  }
  const repoId = await host.page.evaluate(
    async (args) => {
      const result = await window.__store!.getState().importNestedRepos({
        ...args,
        mode: 'project',
        runtimeEnvironmentId: null
      })
      const row = (await window.api.repos.list()).find(
        (r) => r.kind === 'folder' && r.displayName === args.groupName && !r.projectGroupId
      )
      if (result.importedCount !== 1 || result.failedCount || !row) {
        throw new Error('未登记独立父目录')
      }
      return row.id
    },
    { parentPath, projectPaths, groupName: name }
  )
  plan(materials, version)
  const id = randomUUID()
  const key = `.bw/planning/${version}/data.json`
  const repositories = ['ui', 'core'].map((part) => `github.com/${name}/${part}`)
  return {
    repoId,
    record: {
      id,
      name,
      associationKey: projectPrefix + id,
      revision: git(materials, 'rev-parse', 'HEAD'),
      validUntil: Date.now() + 600000,
      files: {
        '.bw/repositories.json': JSON.stringify({ schema_version: 1, name, repositories }),
        [key]: git(materials, 'show', `HEAD:${key}`)
      }
    }
  }
}

projectTest.use({
  seedTestRepo: false,
  trace: 'off',
  workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' }
})
projectTest(
  'M221-02 · 两个双仓父目录都有共享编号，访客项目墙只展示团队项',
  {
    annotation: [
      ...pointNotes('M221', { 'visibility/list': action }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '两端未绑定群，主人只将第一个父目录设为团队项目，访客本机无项目。'
      },
      {
        type: '前提',
        description:
          'Windows 回环配对，停机预置两个共享编号，通用区使用独立测试仓提交的两份版本资料。'
      },
      {
        type: '范围',
        description:
          '实查完全访问下两条远端登记和项目墙。未向通用区发布，不核对正式版与草稿或跨机访问。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp, projects }, info) => {
    projectTest.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '仅 Windows 回环配对'
    )
    await handleStatusNotice(page)
    const identity = await electronApp.evaluate(({ app }) => ({
      pid: process.pid,
      userDataDir: app.getPath('userData')
    }))
    const guest: LocalDesktop = {
      ...identity,
      page,
      restart: async () => {
        throw new Error('访客不重启')
      }
    }
    await withLocalDesktop(info, async (host) => {
      info.setTimeout(300000)
      const team = await register(host, projects.A, 'weekly-shared', 'v1.2')
      const personal = await register(host, projects.B, 'private-notes', 'v3.4')
      const entries = [team, personal]
      await host.restart(async () => {
        mutateStoppedProfileState(host.userDataDir, (state) => {
          if (!Array.isArray(state.repos)) {
            throw new Error('缺少登记表')
          }
          for (const item of entries) {
            const repo = state.repos.find((r) => r.id === item.repoId)
            if (!repo || repo.kind !== 'folder' || repo.workbenchProjectId) {
              throw new Error('父目录不符')
            }
            repo.workbenchProjectId = item.record.id
            repo.projectVisibility = 'personal'
          }
        })
      })
      await host.page.evaluate(
        (repoId) => window.api.repos.update({ repoId, updates: { projectVisibility: 'team' } }),
        team.repoId
      )
      const saved = await host.page.evaluate(() => window.api.repos.list())
      for (const item of entries) {
        expect(saved.find((r) => r.id === item.repoId)).toMatchObject({
          kind: 'folder',
          workbenchProjectId: item.record.id,
          projectVisibility: item === team ? 'team' : 'personal'
        })
      }
      // Supply both publications equally. The host registry and wall do all visibility filtering.
      await electronApp.evaluate(
        ({ ipcMain }, records) => {
          ipcMain.removeHandler('teamCollaboration:project')
          ipcMain.handle('teamCollaboration:project', (_event, request) => {
            const record = records.find((row) => row.id === request.id)
            if (!record || request.action !== 'read') {
              throw new Error('非测试资料读取')
            }
            return record
          })
          ipcMain.removeHandler('teamCollaboration:projectIssues')
          ipcMain.handle('teamCollaboration:projectIssues', () => [])
        },
        entries.map((item) => item.record)
      )
      const pair = await fullDesktopPair({ guest, host }, '项目发布机')
      try {
        const environmentId = await pair.connect(false)
        const owner = toRuntimeExecutionHostId(environmentId)
        const teamSection = page.locator('section.wall-group').filter({
          has: page.getByRole('heading', { name: /^团队项目/ })
        })
        const proof = await evidence(page, info)
        try {
          await proof.check(
            action,
            '访客能读取两条带编号的远端登记，团队项目中仅有 weekly-shared，个人对照不出现在墙上。',
            teamSection,
            async () => {
              const remote = await page.evaluate(
                async ({ environmentId, owner }) => {
                  const store = window.__store!
                  await store
                    .getState()
                    .fetchRepos({ runtimeEnvironmentId: environmentId, throwOnError: true })
                  return store
                    .getState()
                    .repos.filter((r) => r.executionHostId === owner && r.kind === 'folder')
                },
                { environmentId, owner }
              )
              expect(remote).toHaveLength(2)
              for (const item of entries) {
                const repo = remote.find((r) => r.workbenchProjectId === item.record.id)
                expect(repo?.projectVisibility).toBe(item === team ? 'team' : 'personal')
                expect(repo?.projectGroupId).toBeFalsy()
              }
              await page.getByRole('button', { name: '项目墙', exact: true }).click()
              await expect(teamSection).toBeVisible()
              const cards = teamSection.locator('[data-workbench-project-key]')
              await expect(cards).toHaveCount(1)
              await expect(cards).toHaveAttribute('data-workbench-project-key', team.record.id)
              await expect(cards.locator('.pcard-name')).toHaveText(team.record.name)
              await expect(page.locator('.wb-wall .pcard-name')).toHaveCount(1)
              await expect(page.locator('.wb-wall')).not.toContainText(personal.record.name)
              expect(await page.evaluate(() => window.api.repos.list())).toHaveLength(0)
              return `两条远端登记均有原编号，本机零仓库。团队分区只有 ${await cards.locator('.pcard-name').innerText()}`
            },
            ['M221/visibility/list']
          )
        } finally {
          await proof.close()
        }
      } finally {
        await pair.revoke()
      }
    })
  }
)
