import type { CodeHubApi } from '../../../../src/shared/codehub-api'
import { pointNotes } from '../../support/point-notes'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { git, notes } from '../../support/version-projects'

const ordinary = '从 B 的普通议题打开创建器并核对父项目'
const refresh = '只看 B 时刷新 CodeHub 议题'
const detail = '打开 B 刷新后的第 31 号议题'

const test = taskTest((root) => {
  const c = path.join(root, 'project-C')
  git(root, 'init', '--initial-branch=main', c)
  git(c, 'commit', '--allow-empty', '-m', 'Seed project C')
  git(c, 'remote', 'add', 'origin', 'https://codehub.example.invalid/fixture/project-C.git')
})

test(
  'M218-01 · 从全局任务页改选父目录成员，从同号议题开工预选父项目且不增加项目',
  {
    annotation: [
      ...pointNotes(
        'M218',
        {
          'scope/global': '展开全局任务的项目筛选',
          'scope/manual': '从 A 改成只看 B',
          'scope/browse': '核对浏览后的登记清单'
        },
        {
          M068: { 'scope/duplicate': '展开全局任务的项目筛选' },
          M224: { 'start/ordinary': ordinary },
          M223: { 'identity/codehub': ['从 A 改成只看 B', refresh, detail] }
        }
      ),
      { type: '场景', description: '从 A 切换到成员 B，刷新列表并从 B 的普通议题打开创建器。' },
      { type: '环境', description: '双项目' },
      {
        type: '前提',
        description:
          'A 独立登记且是父目录成员，B、C 仅随父目录导入。隔离主进程为 A、B 返回同号议题。'
      },
      {
        type: '范围',
        description:
          '以 GitHub A 为同号对照，核对本机 CodeHub B 的列表仓库编号、详情仓库路径和远端。未验两份 CodeHub 缓存隔离、GitHub 成员、写回、移除、提交创建、目标绑定、卡片预选及真实服务。'
      }
    ]
  },
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const parentPath = path.dirname(projects.B)
    const imported = await page.evaluate(
      (args) =>
        window.__store!.getState().importNestedRepos({
          ...args,
          groupName: 'Business',
          mode: 'project',
          runtimeEnvironmentId: null
        }),
      { parentPath, projectPaths: [projects.A, projects.B, path.join(parentPath, 'project-C')] }
    )
    expect(imported).toMatchObject({ importedCount: 1, failedCount: 0 })
    const readCatalog = () =>
      page.evaluate(
        async (projectsA) => {
          const store = window.__store!
          await store.getState().fetchRepos({ runtimeEnvironmentId: null })
          const state = store.getState()
          const folder = state.repos.find(
            (repo) => repo.kind === 'folder' && repo.displayName === 'Business'
          )
          const setup = state.projectHostSetups.find((row) => row.repoId === folder?.id)
          const project = state.projects.find((row) => row.id === setup?.projectId)
          const members = project?.members?.filter((row) => row.kind === 'git' && !row.repoId)
          const b = members?.find((row) => row.displayName === 'project-B')
          return {
            A: state.repos.find((repo) => repo.displayName === 'project-A')?.id,
            B: folder && b ? `member:${folder.id}:${b.id}` : undefined,
            alsoMember: project?.members?.some(
              (m) =>
                m.kind === 'git' &&
                m.displayName === 'project-A' &&
                m.sourcePath?.replaceAll('\\', '/') === projectsA
            ),
            names: members
              ?.filter((m) => m.displayName !== 'project-A')
              .map((row) => row.displayName)
              .sort()
          }
        },
        projects.A.replaceAll('\\', '/')
      )
    await expect
      .poll(readCatalog)
      .toMatchObject({ alsoMember: true, names: ['project-B', 'project-C'] })
    const { A, B } = await readCatalog()
    if (!A || !B) {
      throw new Error('缺少独立仓 A 或父目录成员 B')
    }
    const registered = () =>
      page.evaluate(async () =>
        (await window.api.repos.list())
          .map(({ id, displayName }) => ({ id, displayName }))
          .sort((a, b) => a.id.localeCompare(b.id))
      )
    const before = await registered()
    expect(before.map((r) => r.displayName).sort()).toEqual(['Business', 'project-A'])
    const service = await taskSources(electronApp, { A, B })
    const proof = await evidence(page, info)
    const picker = page
      .locator('[data-contextual-tour-target="tasks-search-presets"]')
      .getByRole('combobox', { name: /^(项目|Projects)$/ })
    const menu = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
    const a = page.getByRole('heading', { name: 'needle GitHub A 0', exact: true })
    const b = page.getByRole('heading', { name: 'needle CodeHub B Issue 1', exact: true })
    try {
      await proof.check(
        '展开全局任务的项目筛选',
        '当前显示 A，兼为父目录成员的 A 只列一次，B、C 各可选一次。',
        menu,
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(picker).toContainText('project-A')
          await expect(a).toBeVisible()
          await picker.click()
          for (const name of [/project-A/, /project-B/, /project-C/]) {
            await expect(menu.getByRole('button', { name })).toBeEnabled()
            await expect(menu.getByRole('button', { name })).toBeVisible()
          }
          return menu.innerText()
        },
        ['M218/scope/global', 'M068/scope/duplicate']
      )
      await proof.check(
        '从 A 改成只看 B',
        '筛选只显示 B，列表换成 B 的议题，A 的同号议题消失。',
        b,
        async () => {
          await service.evaluate((s) => {
            s.revision = 1
          })
          await menu.getByRole('button', { name: /project-B/ }).click()
          await menu.getByRole('button', { name: /project-A/ }).click()
          if ((await picker.getAttribute('aria-expanded')) === 'true') {
            await page.keyboard.press('Escape')
          }
          await expect(picker).toContainText('project-B')
          await expect(picker).not.toContainText(/project-[AC]|所有项目|All projects/)
          // B may already be visible during the intermediate mixed selection. Wait for B alone.
          const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
          await expect(filters.locator('[data-github-items-search-input]')).toHaveCount(0)
          await expect(filters.getByPlaceholder(/搜索 codehub|Search CodeHub/i)).toBeVisible()
          await expect(b).toBeVisible()
          await expect(page.getByRole('heading', { name: /^needle GitHub A/ })).toHaveCount(0)
          return `${await picker.innerText()}，${await b.innerText()}`
        },
        ['M218/scope/manual', 'M223/identity/codehub']
      )
      await proof.check(
        '核对浏览后的登记清单',
        '登记的仍是 A 和父目录，两个成员均未独立登记。',
        picker,
        async () => {
          const after = await registered()
          expect(after).toEqual(before)
          const sidebar = await page.evaluate(() =>
            window
              .__store!.getState()
              .repos.map((repo) => repo.id)
              .sort()
          )
          expect(sidebar).toEqual(before.map((repo) => repo.id).sort())
          await expect(b).toBeVisible()
          return after.map((row) => row.displayName).join('、')
        },
        ['M218/scope/browse']
      )
      const latest = page.getByRole('heading', { name: 'needle CodeHub B Issue 2', exact: true })
      await proof.check(
        refresh,
        'B 的第 31 号议题换成第二版，A 的同号议题仍不显示。',
        latest,
        async () => {
          await service.evaluate((s) => {
            s.revision = 2
          })
          await page.getByRole('button', { name: /^(刷新\s*CodeHub|Refresh CodeHub)$/i }).click()
          await expect(latest).toBeVisible()
          await expect(b).toHaveCount(0)
          await expect(page.getByRole('heading', { name: /^needle GitHub A/ })).toHaveCount(0)
          const requests = await service.jsonValue()
          expect(requests.codehub.some((r) => r.revision === 2 && r.kind === 'issue')).toBe(true)
          expect(requests.wrong).toEqual([])
          return latest.innerText()
        },
        ['M223/identity/codehub']
      )
      const marker = '成员 B 第 31 号议题第二版正文'
      const body = page.getByText(marker, { exact: true })
      await proof.check(
        detail,
        '详情请求的成员编号、路径和远端均指向 B，第 31 号议题显示第二版正文。',
        body,
        async () => {
          await electronApp.evaluate(
            ({ ipcMain }, { B, marker, repoPath, remoteUrl }) => {
              ipcMain.removeHandler('codehub:listComments')
              ipcMain.handle('codehub:listComments', () => [])
              ipcMain.removeHandler('codehub:viewTask')
              ipcMain.handle(
                'codehub:viewTask',
                (_event, args: Parameters<CodeHubApi['viewTask']>[0]) => {
                  if (
                    args.repoId !== B ||
                    args.repoPath.replaceAll('\\', '/') !== repoPath ||
                    args.remoteUrl !== remoteUrl ||
                    args.kind !== 'issue' ||
                    args.iid !== 31
                  ) {
                    throw new Error('请求没有指向成员 B 的第 31 号议题')
                  }
                  return {
                    iid: args.iid,
                    title: 'needle CodeHub B Issue 2',
                    description: marker,
                    state: 'opened',
                    url: 'https://codehub.example.invalid/fixture/project-B/issues/31',
                    author: null,
                    assignees: [],
                    reviewers: [],
                    labels: [],
                    sourceBranch: null,
                    targetBranch: null
                  }
                }
              )
            },
            {
              B,
              marker,
              repoPath: projects.B.replaceAll('\\', '/'),
              remoteUrl: git(projects.B, 'remote', 'get-url', 'origin')
            }
          )
          await latest.click()
          await expect(body).toBeVisible()
          expect(await registered()).toEqual(before)
          await expect(page.getByRole('heading', { name: /^needle GitHub A/ })).toHaveCount(0)
          return `请求的成员编号、路径和远端均与 B 一致，正文为「${await body.innerText()}」。`
        },
        ['M223/identity/codehub']
      )
      const composer = page
        .getByRole('dialog')
        .filter({ has: page.locator('div[data-project-combobox-root]') })
      await proof.check(
        ordinary,
        '创建器显示父项目 Business，仍关联 B 的议题，未要求补加仓库。',
        composer,
        async () => {
          await page
            .getByRole('button', { name: /从 Issue 启动工作区|Start workspace from issue/i })
            .click()
          await expect(composer.locator('div[data-project-combobox-root]')).toContainText(
            'Business'
          )
          await expect(composer.locator('[data-workspace-source-pill]')).toContainText(
            'needle CodeHub B Issue 2'
          )
          const parent = before.find((row) => row.displayName === 'Business')!.id
          const target = await page.evaluate(() => {
            const { activeModal, modalData } = window.__store!.getState()
            return { activeModal, modalData }
          })
          expect(target).toMatchObject({
            activeModal: 'new-workspace-composer',
            modalData: {
              initialRepoId: parent,
              initialWorkspaceTarget: { hostId: 'local' },
              linkedWorkItem: {
                provider: 'codehub',
                repoId: B,
                number: 31,
                type: 'issue',
                url: 'https://codehub.example.invalid/fixture/project-B/issues/31'
              }
            }
          })
          expect(target.modalData).not.toHaveProperty('workbenchCreation.projectCycleId')
          expect(await registered()).toEqual(before)
          return '创建目标为已登记的本机父项目 Business，来源是成员 B 的第 31 号议题，登记清单未变。'
        },
        ['M224/start/ordinary']
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)

// M218 starts with C already present. This journey needs two completed scans on opposite
// sides of its creation, and a previously saved spelling different from the scanner's.
const scanTest = taskTest()
const existing = '在父目录项目设置中添加并扫描文件夹中的仓库'
const added = '放入仓库 C 后再次扫描'
const repeat = '保持目录不变，再扫描一次'

scanTest(
  'M217-01 · 重扫父目录保留原有 A、B，放入 C 后连续扫描只新增一次',
  notes(
    'M217',
    { 'scan/existing': existing, 'scan/added': [added, repeat] },
    '在项目设置的「仓库与文件夹」中从添加菜单扫描，新增 C 后连扫两次。',
    '本机临时父目录，A 已单独登记，B 仅是父目录成员。Windows 旧记录的 B 使用相反的路径斜杠。',
    '核对成员、项目编号和本机登记，未打开原卡片、名片或里程碑，未验跨机共享。',
    true
  ),
  async ({ workbenchPage: page, projects }, info) => {
    const parentPath = path.dirname(projects.A)
    const c = path.join(parentPath, 'project-C')
    const imported = await page.evaluate(
      ({ parentPath, projects }) =>
        window.__store!.getState().importNestedRepos({
          parentPath,
          projectPaths: [projects.A, projects.B],
          groupName: 'Business',
          mode: 'project',
          runtimeEnvironmentId: null
        }),
      { parentPath, projects }
    )
    expect(imported).toMatchObject({ importedCount: 1, failedCount: 0 })
    // A concurrent repos:changed fetch may supersede the import's catalog refresh.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const state = window.__store!.getState()
            const folder = state.repos.find(
              (r) => r.kind === 'folder' && r.displayName === 'Business'
            )
            const setup = state.projectHostSetups.find((s) => s.repoId === folder?.id)
            return state.projects
              .find((p) => p.id === setup?.projectId)
              ?.members?.filter((m) => m.kind === 'git')
              .map((m) => m.displayName)
              .sort()
          }),
        { message: '等待父目录项目载入 A、B 两个成员', timeout: 20000 }
      )
      .toEqual(['project-A', 'project-B'])
    const projectId = await page.evaluate(async (parentPath) => {
      const store = window.__store!
      const state = store.getState()
      const folder = state.repos.find((r) => r.kind === 'folder' && r.displayName === 'Business')
      const setup = state.projectHostSetups.find((s) => s.repoId === folder?.id)
      const project = state.projects.find((p) => p.id === setup?.projectId)
      if (!folder || !project?.members) {
        throw new Error('未能定位父目录项目')
      }
      const scan = await window.api.projectGroups.scanNested({ path: parentPath })
      const b = scan.repos.find((r) => r.displayName === 'project-B')
      if (!b) {
        throw new Error('未发现成员 B')
      }
      if (/^[A-Za-z]:/.test(b.path)) {
        const old = b.path.includes('\\')
          ? b.path.replaceAll('\\', '/')
          : b.path.replaceAll('/', '\\')
        const members = project.members.map((m) =>
          m.displayName === 'project-B' ? { ...m, sourcePath: old } : m
        )
        await state.updateProject(project.id, { members }, 'local')
        const saved = store.getState().projects.find((p) => p.id === project.id)
        if (saved?.members?.find((m) => m.displayName === 'project-B')?.sourcePath !== old) {
          throw new Error('未能准备 B 的旧路径写法')
        }
      }
      state.openSettingsTarget({ pane: 'repo', repoId: folder.id, hostId: 'local' })
      state.openSettingsPage()
      return project.id
    }, parentPath)
    const title = /仓库与文件夹|Repositories & folders/i
    await page.getByRole('button', { name: title }).click()
    const section = page.getByRole('heading', { name: title, level: 3 }).locator('../../..')
    const add = section.getByRole('button', { name: /^(添加|Add)$/i })
    const catalog = () =>
      page.evaluate(async (id) => {
        const project = (await window.api.projects.list()).find((p) => p.id === id)
        if (!project?.members) {
          throw new Error('原项目已不存在')
        }
        return {
          repos: (await window.api.repos.list()).map((r) => r.id).sort(),
          members: project.members
            .filter((m) => m.kind === 'git')
            .map((m) => ({
              id: m.id,
              name: m.displayName,
              path: m.sourcePath?.replaceAll('\\', '/'),
              repo: m.repoId
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
        }
      }, projectId)
    const original = await catalog()
    expect(original.members.map((m) => m.name)).toEqual(['project-A', 'project-B'])
    expect(original.members[1].path).toBe(projects.B.replaceAll('\\', '/'))
    const unchanged = page.getByText(
      /^(未在文件夹中发现新仓库|No new repositories found in folder)$/i
    )
    const found = page.getByText(
      /^(已从文件夹添加 1 个仓库|Added 1 repositor(?:y|ies) from folder)$/i
    )
    async function scan(count: number, adding: boolean) {
      const result = adding ? found : unchanged
      await expect(result).toHaveCount(0)
      await add.click()
      await page
        .getByRole('menuitem', { name: /扫描文件夹中的仓库|Scan folder for repositories/i })
        .click()
      await expect(result).toBeVisible()
      await expect(add).toBeEnabled()
      const now = await catalog()
      expect(now.repos).toEqual(original.repos)
      expect(now.members).toHaveLength(count)
      expect(now.members.slice(0, 2)).toEqual(original.members)
      if (count === 3) {
        expect(now.members[2]).toMatchObject({ name: 'project-C', path: c.replaceAll('\\', '/') })
      }
      for (const member of now.members) {
        await expect(section.getByText(member.name, { exact: true })).toBeVisible()
      }
      return now.members
    }
    const proof = await evidence(page, info)
    let saved = original.members
    try {
      await proof.check(
        existing,
        '没有发现新仓库，原项目仍只有 A、B。',
        section,
        async () => {
          const members = await scan(2, false)
          return `原项目成员编号不变，清单为 ${members.map((m) => m.name).join('、')}。`
        },
        ['M217/scan/existing']
      )
      await proof.check(
        added,
        '只新增 C，A、B 保留原编号，独立登记清单不变。',
        section,
        async () => {
          git(parentPath, 'init', '--initial-branch=main', c)
          git(c, 'commit', '--allow-empty', '-m', 'Seed project C')
          saved = await scan(3, true)
          return `原项目现有 ${saved.map((m) => m.name).join('、')}，C 的路径与新仓一致。`
        },
        ['M217/scan/added']
      )
      await proof.check(
        repeat,
        '没有发现新仓库，三个成员的编号与路径均不变。',
        section,
        async () => {
          const members = await scan(3, false)
          expect(members).toEqual(saved)
          return `原项目保留 ${members.length} 个成员，编号和路径均未变化。`
        },
        ['M217/scan/added']
      )
    } finally {
      await proof.close()
    }
  }
)
