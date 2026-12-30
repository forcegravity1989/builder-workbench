import { execFileSync } from 'node:child_process'
import { mkdirSync, readFile } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import {
  expect,
  type ElectronApplication,
  type Page,
  type TestInfo
} from '@stablyai/playwright-test'
import { launchHeadlessPairedRuntimeHost } from './headless-paired-runtime-host'
import { selectPairedRuntimeEnvironment } from './paired-client-runtime-environment'

async function serveCloneFixture(repoPath: string) {
  execFileSync('git', ['update-server-info'], { cwd: repoPath })
  const gitDir = path.join(repoPath, '.git')
  const prefix = '/remote-clone.git/'
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    const file = path.resolve(gitDir, pathname.slice(prefix.length))
    if (!pathname.startsWith(prefix) || !file.startsWith(gitDir + path.sep)) {
      response.writeHead(404).end()
      return
    }
    readFile(file, (error, contents) => {
      if (error) {
        response.writeHead(404).end()
        return
      }
      response.end(contents)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('Clone fixture did not listen on TCP')
  }
  return {
    url: `http://127.0.0.1:${address.port}/remote-clone.git`,
    close: () => server.close()
  }
}

export async function verifyWallProjectGroupAdmission(
  page: Page,
  electronApp: ElectronApplication,
  seededRepoPath: string,
  info: TestInfo
): Promise<void> {
  const paths = [
    'direct-repo',
    'move-repo',
    'new-repo',
    'peer-repo',
    'bridge-repo',
    'remote-anchor',
    'remote-clone-source',
    'target-anchor'
  ].map((name) => path.join(path.dirname(seededRepoPath), name))
  for (const cwd of paths) {
    mkdirSync(cwd)
    execFileSync('git', ['init', '--initial-branch=main'], { cwd })
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Workbench E2E',
        '-c',
        'user.email=e2e@test.local',
        'commit',
        '--allow-empty',
        '-m',
        'seed'
      ],
      { cwd }
    )
  }
  for (const cwd of [paths[3], paths[4]]) {
    execFileSync(
      'git',
      ['remote', 'add', 'origin', 'https://git.example.invalid/team/shared.git'],
      {
        cwd
      }
    )
  }
  const fixture = await page.evaluate(
    async ({ seededRepoPath, paths }) => {
      const state = window.__store!.getState()
      const seed = state.repos.find(
        (repo) => repo.path.replaceAll('\\', '/') === seededRepoPath.replaceAll('\\', '/')
      )
      const direct = await state.addRepoPath(paths[0], 'git', { runtimeEnvironmentId: null })
      const move = await state.addRepoPath(paths[1], 'git', { runtimeEnvironmentId: null })
      const peer = await state.addRepoPath(paths[3], 'git', { runtimeEnvironmentId: null })
      const anchor = await state.addRepoPath(paths[7], 'git', { runtimeEnvironmentId: null })
      const representative = await state.createProjectGroup('同仓项目组', 'local')
      const target = await state.createProjectGroup('目标项目组', 'local')
      const source = await state.createProjectGroup('来源项目组', 'local')
      if (
        seed?.projectVisibility !== 'team' ||
        !anchor ||
        !direct ||
        !move ||
        !peer ||
        !representative ||
        !target ||
        !source
      ) {
        throw new Error('Could not prepare wall group admission fixture')
      }
      if (
        !(await state.moveProjectToGroup(anchor, target.id)) ||
        !(await state.moveProjectToGroup(seed, target.id)) ||
        !(await state.moveProjectToGroup(move, source.id)) ||
        !(await state.moveProjectToGroup(peer, representative.id))
      ) {
        throw new Error('Could not assign fixture group memberships')
      }
      return {
        teamId: seed.id,
        directId: direct.id,
        moveId: move.id,
        peerId: peer.id,
        representativeId: representative.id,
        targetId: target.id,
        sourceId: source.id
      }
    },
    { seededRepoPath, paths }
  )

  const wall = page.locator('[data-screen="wall"]')
  await expect(wall).toBeVisible()
  const card = wall.locator('[data-workbench-project-key]').filter({
    has: page.getByRole('button', { name: '目标项目组', exact: true })
  })
  const openPicker = async () => {
    await card.locator('[data-repo-header-action]').click()
    await page
      .getByRole('menuitem', { name: '添加代码仓库到此组', exact: true })
      .press('ArrowRight')
  }
  const membership = (repoId: string) =>
    page.evaluate(
      async (id) =>
        (await window.api.repos.list()).find((repo) => repo.id === id)?.projectGroupId ?? null,
      repoId
    )

  // The team checkout keeps its native membership but has a separate wall card.
  const team = wall.locator(`[data-workbench-project-id="${fixture.teamId}"]`)
  await expect(team.locator('.pcard-name')).toHaveText('配置真壳项目')
  await expect(team.getByRole('button', { name: '成员', exact: true })).toHaveCount(0)
  await expect.poll(() => membership(fixture.teamId)).toBe(fixture.targetId)
  await openPicker()
  await page.getByRole('menuitem', { name: 'direct-repo', exact: true }).click()
  const members = page.locator('.pcard-member-list')
  await expect(members.getByRole('button', { name: 'direct-repo', exact: true })).toBeVisible()
  await expect.poll(() => membership(fixture.directId)).toBe(fixture.targetId)
  await page.keyboard.press('Escape')

  await openPicker()
  const sourceRow = page.getByRole('menuitem', { name: /move-repo.*来源项目组/ })
  await sourceRow.click()
  await expect(page.getByText('将「move-repo」从「来源项目组」移到「目标项目组」？')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ animations: 'disabled', path: info.outputPath('bw-wall-group-move.jpg') })
  await page.getByRole('menuitem', { name: '取消', exact: true }).click()
  await expect(sourceRow).toBeFocused()
  await expect.poll(() => membership(fixture.moveId)).toBe(fixture.sourceId)
  await sourceRow.click()
  await page.getByRole('menuitem', { name: '移入 目标项目组', exact: true }).click()
  await expect.poll(() => membership(fixture.moveId)).toBe(fixture.targetId)
  await expect(card.getByRole('button', { name: '成员', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  await expect(members.getByRole('button', { name: 'move-repo', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await electronApp.evaluate(({ dialog }, pathToAdd) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pathToAdd], bookmarks: [] })
  }, paths[2])
  await openPicker()
  await page.getByRole('menuitem', { name: '添加项目…', exact: true }).click()
  const admission = page.getByRole('dialog').filter({
    hasText:
      /(?:加入项目组|Add to project group) 目标项目组 · (?:本机|This Computer|This device|Local)/i
  })
  await expect(admission).toBeVisible()
  await admission.getByRole('button', { name: /Browse folder|浏览文件夹/ }).click()
  await expect(admission).toBeHidden()
  await expect(wall).toBeVisible()
  await expect(members.getByRole('button', { name: 'new-repo', exact: true })).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await window.api.repos.list()).find((repo) => repo.displayName === 'new-repo')
            ?.projectGroupId
      )
    )
    .toBe(fixture.targetId)
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('bw-wall-group-admitted.jpg')
  })

  await page.keyboard.press('Escape')
  const registeredMembers = await page.evaluate(
    async (groupId) =>
      (await window.api.repos.list())
        .filter((repo) => repo.projectGroupId === groupId)
        .map((repo) => repo.id)
        .sort(),
    fixture.targetId
  )
  const selectedProjects = () =>
    page.evaluate(() => [...window.__store!.getState().filterRepoIds].sort())

  await card.getByRole('button', { name: '目标项目组', exact: true }).click()
  await expect(wall).toBeHidden()
  expect(registeredMembers).toContain(fixture.teamId)
  await expect
    .poll(selectedProjects)
    .toEqual(registeredMembers.filter((id) => id !== fixture.teamId))
  await page.getByRole('button', { name: '项目墙', exact: true }).click()
  await card.getByRole('button', { name: '成员', exact: true }).click()
  await members.getByRole('button', { name: 'direct-repo', exact: true }).click()
  await expect(wall).toBeHidden()
  await expect.poll(selectedProjects).toEqual([fixture.directId])
  const versionGuide = page.locator('[data-contextual-tour-panel="workbench-versions"]')
  if (await versionGuide.isVisible()) {
    await versionGuide.locator('[data-contextual-tour-skip]').click()
  }
  const versionSection = page.locator('[data-workbench-version-section]')
  await versionSection.getByText('版本', { exact: true }).hover()
  await page.getByRole('button', { name: '新建版本', exact: true }).click()
  const newVersion = page.getByRole('dialog', { name: '新建版本', exact: true })
  await expect(
    newVersion.getByRole('combobox', { name: '项目', exact: true }).locator('option:checked')
  ).toHaveText('direct-repo')
  await page.keyboard.press('Escape')
  await expect(newVersion).toBeHidden()

  await page.getByRole('button', { name: /^(Workspace options|工作区选项)/i }).click()
  await page.getByRole('menuitem', { name: /^(Projects|项目)\s*direct-repo$/i }).press('ArrowRight')
  await page.getByRole('button', { name: /^(Clear|清除)$/i }).click()
  await expect.poll(selectedProjects).toEqual([])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '项目墙', exact: true }).click()
  await expect(wall).toBeVisible()

  const host = await launchHeadlessPairedRuntimeHost()
  let cloneOrigin: Awaited<ReturnType<typeof serveCloneFixture>> | undefined
  try {
    const seedRemoteGroup = async (repoPath: string, name: string) => {
      const {
        result: { repo }
      } = await host.client.call<{ repo: { id: string } }>('repo.add', {
        path: repoPath,
        kind: 'git'
      })
      const {
        result: { group }
      } = await host.client.call<{ group: { id: string } }>('projectGroup.create', { name })
      const repoSelector = `id:${repo.id}`
      await host.client.call('repo.update', {
        repo: repoSelector,
        updates: { projectVisibility: 'team' }
      })
      await host.client.call('projectGroup.moveProject', { repo: repoSelector, groupId: group.id })
      return { repoSelector, groupId: group.id }
    }
    const remote = await seedRemoteGroup(paths[4], '远程来源组')
    const destination = await seedRemoteGroup(paths[5], '远程目标组')
    await selectPairedRuntimeEnvironment(page, {
      name: '项目组验收主机',
      pairingUrl: host.offer.pairingUrl,
      reusedProfile: false
    })
    await page.getByRole('button', { name: '刷新项目目录和墙卡信息', exact: true }).click()

    const search = page.getByRole('textbox', { name: '搜索项目' })
    const location = wall.getByRole('group', { name: '项目来源', exact: true })
    await location.getByRole('button', { name: '远程', exact: true }).click()
    const remoteCards = wall.locator('[data-workbench-project-key]')
    const checkTeamCards = async () => {
      await expect(remoteCards).toHaveCount(2)
      for (const name of ['bridge-repo', 'remote-anchor']) {
        await expect(remoteCards.getByRole('button', { name, exact: true })).toBeVisible()
      }
      await expect(remoteCards.getByRole('button', { name: '成员', exact: true })).toHaveCount(0)
      await expect(members).toHaveCount(0)
    }
    await checkTeamCards()
    await remoteCards
      .filter({ has: page.getByRole('button', { name: 'bridge-repo', exact: true }) })
      .locator('[data-repo-header-action]')
      .click()
    await page.getByRole('menuitem', { name: /^(移至群组|Move to group)$/ }).press('ArrowRight')
    await expect(page.getByRole('menuitem', { name: '远程来源组', exact: true })).toBeDisabled()
    await expect(page.getByRole('menuitem', { name: '同仓项目组', exact: true })).toHaveCount(0)
    await page.getByRole('menuitem', { name: '远程目标组', exact: true }).click()
    await expect
      .poll(async () => {
        const { result } = await host.client.call<{ repo: { projectGroupId?: string } }>(
          'repo.show',
          { repo: remote.repoSelector }
        )
        return result.repo.projectGroupId
      })
      .toBe(destination.groupId)
    await expect.poll(() => membership(fixture.peerId)).toBe(fixture.representativeId)

    const refresh = page.getByRole('button', { name: '刷新项目目录和墙卡信息', exact: true })
    await refresh.click()
    await expect(refresh).toBeEnabled()
    await checkTeamCards()

    // Switching back to all hosts keeps the shared checkout with its local representative.
    const member = (name: string) => members.getByRole('button', { name, exact: true })
    await location.getByRole('button', { name: '全部', exact: true }).click()
    await search.fill('同仓项目组')
    const localGroup = wall.locator('[data-workbench-project-key]').filter({
      has: page.getByRole('button', { name: '同仓项目组', exact: true })
    })
    await expect(localGroup.locator('.pcard-avatar-trigger')).toHaveCount(2)
    await expect(members).toHaveCount(0)
    await localGroup.getByRole('button', { name: '成员', exact: true }).click()
    await expect(member('peer-repo')).toBeVisible()
    await expect(member('bridge-repo')).toHaveCount(0)
    await expect(member('remote-anchor')).toHaveCount(0)
    await page.screenshot({
      animations: 'disabled',
      path: info.outputPath('bw-wall-group-merged-card.jpg')
    })
    await page.keyboard.press('Escape')

    cloneOrigin = await serveCloneFixture(paths[6])
    const cloneUrl = cloneOrigin.url
    const cloneRoot = path.join(path.dirname(seededRepoPath), 'clone-target')
    const cloneParent = path.join(cloneRoot, 'projects')
    const workspaceDir = path.join(cloneRoot, 'workspaces')
    mkdirSync(workspaceDir, { recursive: true })
    await page.evaluate(
      (dir) => window.__store!.getState().updateSettings({ workspaceDir: dir, uiLanguage: 'zh' }),
      workspaceDir
    )
    execFileSync('git', ['remote', 'add', 'origin', cloneUrl], { cwd: paths[6] })
    const { result } = await host.client.call<{ repo: { id: string } }>('repo.add', {
      path: paths[6],
      kind: 'git'
    })
    await host.client.call('repo.update', {
      repo: `id:${result.repo.id}`,
      updates: { projectVisibility: 'team' }
    })
    await search.fill('remote-clone-source')
    await page.getByRole('button', { name: '刷新项目目录和墙卡信息', exact: true }).click()
    const cloneCard = wall.locator('[data-workbench-project-key]').filter({
      has: page.getByRole('button', { name: 'remote-clone-source', exact: true })
    })
    const originalKey = await cloneCard.getAttribute('data-workbench-project-key')
    expect(originalKey).toBeTruthy()
    await cloneCard.getByRole('button', { name: '代码仓操作', exact: true }).click()
    await page.getByRole('menuitem', { name: '克隆到本机', exact: true }).click()
    const cloneDialog = page.getByRole('dialog', { name: '克隆到本机', exact: true })
    await expect(cloneDialog).toBeVisible()
    await page.screenshot({
      animations: 'disabled',
      path: info.outputPath('bw-wall-clone-to-local.jpg')
    })
    await expect(cloneDialog.getByText('父文件夹', { exact: true })).toBeVisible()
    await expect(cloneDialog.getByRole('textbox').nth(0)).toHaveValue(cloneUrl)
    await expect(cloneDialog.getByRole('textbox').nth(1)).toHaveValue(cloneParent)
    const confirmClone = cloneDialog.getByRole('button', { name: '克隆', exact: true })
    await expect(confirmClone).toBeFocused()
    await confirmClone.press('Enter')
    await expect(cloneDialog).toBeHidden()
    const clonePath = path.join(cloneParent, 'remote-clone')
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: clonePath, encoding: 'utf8' })).toBe(
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: paths[6], encoding: 'utf8' })
    )
    const localRepo = await page.evaluate(
      async (checkoutPath) =>
        (await window.api.repos.list()).find(
          (repo) => repo.path.replaceAll('\\', '/') === checkoutPath.replaceAll('\\', '/')
        ),
      clonePath
    )
    expect(localRepo?.id).toBeTruthy()
    await expect
      .poll(() =>
        page.evaluate((repoId) => {
          const state = window.__store!.getState()
          return (
            !!repoId &&
            state.worktreesByRepo[repoId]?.some(
              (worktree) => worktree.id === state.activeWorktreeId
            )
          )
        }, localRepo?.id)
      )
      .toBe(true)
    const versionGuide = page.locator('[data-contextual-tour-panel="workbench-versions"]')
    if (await versionGuide.isVisible()) {
      await versionGuide.locator('[data-contextual-tour-skip]').click()
    }
    await page.screenshot({
      animations: 'disabled',
      path: info.outputPath('bw-wall-clone-workspace.jpg')
    })
    await page.getByRole('button', { name: '项目墙', exact: true }).click()
    await search.fill('remote-clone')
    const mergedCloneCard = wall.locator('[data-workbench-project-key]')
    await expect(mergedCloneCard).toHaveCount(1)
    await expect(mergedCloneCard).toHaveAttribute('data-workbench-project-key', originalKey!)
    const cloneSources = mergedCloneCard.getByRole('group', { name: '项目来源（主机）' })
    await expect(cloneSources.locator('.pcard-avatar-trigger')).toHaveCount(2)
    await mergedCloneCard.getByRole('button', { name: '代码仓操作', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: '克隆到本机', exact: true })).toBeDisabled()
  } finally {
    cloneOrigin?.close()
    await host.dispose()
  }
}
