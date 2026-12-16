import { wallPicker } from './wall-picker.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { Blocked, requireFixture } from './support.mjs'
import { prepareFixture } from './wall-fixture.mjs'
import { exerciseWallOverview } from './wall-overview.mjs'

const options = { timeout: 6000 }
const nameMatch = (n) => ({ name: n, exact: typeof n === 'string' })
const sameName = 'Same synthetic project'
const saved = 'Synthetic saved brief'
const remaining = {
  M024: 'Native picker and team repository admission were not exercised. Local picker results were injected.',
  M028: 'Remote host charter and real default branch selection were not exercised.',
  M029: 'Native picker was not exercised. The local picker result was injected.',
  M030: 'Actual version totals and timestamps, source selection across hosts and unknown readings were not exercised.',
  M032: 'OS window resizing and incremental worktree and metric readings were not exercised.',
  M141: 'Removing one of two same-name projects across two hosts was not exercised.',
  M159: 'Remote review, missing repository and denied access were not exercised.'
}

async function survey(ctx, selected) {
  const { config, page } = ctx
  requireFixture(
    config.isolated === true && config.wallDisposableProfile === true,
    'Use a fresh, disposable Windows profile isolated from external networking for each wall case'
  )
  const { output, fixtures, git } = await prepareFixture(ctx, selected)
  const rootFor = (name) => fixtures.find((fixture) => fixture.name === name).root
  const charterFor = (name) => path.join(rootFor(name), '.bw', 'project.toml')
  const display = (name) => (name.startsWith('same-') ? sameName : name)
  const h = { record: ctx.event, shot: ctx.shot }
  const workspace = path.join(output, 'worktrees')
  mkdirSync(workspace)
  await page.evaluate(async (directory) => {
    await window.__store.getState().updateSettings({ workspaceDir: directory })
  }, workspace)
  const onboarding = await page.evaluate(() => window.api.onboarding.get())
  if (onboarding.closedAt === null) {
    const dialog = page.locator('[data-onboarding-modal]')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await page
      .getByRole('dialog', { name: /\u8df3\u8fc7.*\u5f15\u5bfc|Skip onboarding/ })
      .getByRole('button', { name: /^(\u8df3\u8fc7|Skip)$/ })
      .evaluate((button) => button.click())
    await dialog.waitFor({ state: 'hidden' })
  }
  const button = (name, el = page) => el.getByRole('button', nameMatch(name))
  const item = (name) => page.getByRole('menuitem', nameMatch(name))
  const findCard = (name) => page.locator('.pcard').filter({ has: button(name) })
  const cardOf = (id) => page.locator(`.pcard[data-workbench-project-id="${id}"]`)
  const wallScreen = page.locator('[data-screen="wall"]')
  const close = page.locator('[data-close-config]')
  const ready = (el) => el.waitFor({ state: 'visible', ...options })
  const getState = () =>
    page.evaluate(() => {
      const s = window.__store.getState()
      return {
        active: s.activeWorktreeId,
        filters: s.filterRepoIds,
        modal: s.activeModal,
        tabs: Object.fromEntries(Object.entries(s.tabsByWorktree).map(([k, v]) => [k, v.length])),
        repos: s.repos.map(
          ({
            id,
            path,
            displayName,
            kind,
            executionHostId,
            runtimeEnvironmentId,
            projectGroupId
          }) => ({
            id,
            path,
            displayName,
            kind,
            executionHostId,
            runtimeEnvironmentId,
            projectGroupId
          })
        ),
        groups: s.projectGroups.map(({ id, name, executionHostId }) => ({
          id,
          name,
          executionHostId
        }))
      }
    })
  const run = async (id, scope, exercise) => {
    if (id !== selected) {
      return
    }
    ctx.step(scope)
    const coverageGap = await exercise((label, details) => ctx.event(label, details))
    ctx.check('Local scope assertions passed', true)
    throw new Blocked(coverageGap ?? remaining[id])
  }
  const openWall = async () => {
    if (!(await wallScreen.isVisible())) {
      await button('项目墙').click(options)
    }
    await ready(wallScreen)
  }
  const { localPick, waitRegistered } = wallPicker(page, rootFor, getState, options)
  const settings = async (id) => {
    await openWall()
    await cardOf(id).locator('[data-workbench-edit-charter]').click(options)
    await ready(close)
  }
  const closeSettings = async () => {
    if (await close.isVisible()) {
      await close.click(options)
      await close.waitFor({ state: 'hidden', ...options })
    }
  }
  const seeded = await page.evaluate(
    async (specs) => {
      const s = () => window.__store.getState()
      const seeded = {}
      for (const spec of specs) {
        const r = await s().addRepoPath(spec.root, spec.kind, { runtimeEnvironmentId: null })
        if (!r) {
          throw new Error(`Synthetic setup could not register ${spec.name}`)
        }
        await s().updateRepo(r.id, { displayName: spec.label })
        seeded[spec.name] = r.id
      }
      const groups = {}
      const seeds = [
        ['Source Group', 'source-seed'],
        ['Target Group', 'target-seed']
      ]
      for (const [groupName, repoName] of seeds.filter(([, name]) => seeded[name])) {
        const group = await s().createProjectGroup(groupName, 'local')
        if (
          !group ||
          !(await s().moveProjectToGroup(
            s().repos.find((r) => r.id === seeded[repoName]),
            group.id
          ))
        ) {
          throw new Error(`Fixture could not create group ${groupName}`)
        }
        groups[groupName] = group.id
      }
      return { seeded, groups }
    },
    fixtures
      .filter((f) => !/^(picked-|group-new)/.test(f.name))
      .map((f) => ({ ...f, label: display(f.name) }))
  )
  const ids = seeded.seeded
  h.record('synthetic fixture registrations and groups', seeded)
  await openWall()
  await h.shot('wall-initial')
  if (selected === 'M032' || selected === 'M030') {
    await exerciseWallOverview({ page, options, nameMatch, cardOf, ids, ready, openWall, run, h })
    return
  }

  await run(
    'M029',
    'Group-card registration via injected native picker result, local cross-group confirmation and project filters',
    async (log) => {
      const group = 'Target Group'
      const submenu = async () => {
        await openWall()
        await findCard(group).locator('[data-wall-group-action]').click(options)
        const sub = item('添加代码仓库到此组')
        await sub.press('ArrowRight', options)
        await ready(page.locator('[data-wall-group-repo-list]'))
      }
      await submenu()
      await item('添加项目…').press('Enter', options)
      const admission = await localPick('group-new')
      log('native add entry', admission)
      assert(admission.groupTarget?.startsWith(`${group} · `))
      assert.equal(admission.groupHost, 'local')
      assert.equal(admission.stayOnProjectWall, true)
      const added = await waitRegistered('group-new')
      await page.waitForFunction(
        ({ id, groupId }) =>
          window.__store.getState().repos.some((r) => r.id === id && r.projectGroupId === groupId),
        { id: added.id, groupId: seeded.groups[group] },
        options
      )
      const grouped = (await getState()).repos.find((r) => r.id === added.id)
      log('group registration', grouped)
      assert.equal(grouped.executionHostId ?? 'local', 'local')
      assert.equal(grouped.runtimeEnvironmentId ?? null, null)
      if (await button('成员').count()) {
        await page.keyboard.press('Escape')
      }
      await submenu()
      await item(/source-seed/).press('Enter', options)
      const confirm = item(`移入 ${group}`)
      await ready(confirm)
      const confirmation = await page.locator('[data-wall-group-repo-list]').innerText(options)
      log('cross-group prompt', confirmation)
      assert(
        confirmation.includes('Source Group') &&
          confirmation.includes(group) &&
          confirmation.includes('source-seed')
      )
      await h.shot('M029-move-confirm')
      await item('取消').press('Enter', options)
      const before = (await getState()).repos.find(
        (r) => r.id === ids['source-seed']
      ).projectGroupId
      log('cancel kept source group', before)
      assert.equal(before, seeded.groups['Source Group'])
      await item(/source-seed/).press('Enter', options)
      await confirm.press('Enter', options)
      await page.waitForFunction(
        ({ id, groupId }) =>
          window.__store.getState().repos.some((r) => r.id === id && r.projectGroupId === groupId),
        { id: ids['source-seed'], groupId: seeded.groups[group] },
        options
      )
      log(
        'confirmed target membership',
        (await getState()).repos.filter((r) => r.projectGroupId === seeded.groups[group])
      )
      if (await page.locator('.pcard-member-list').isVisible()) {
        await page.keyboard.press('Escape')
      }
      await openWall()
      await button(group, findCard(group)).click(options)
      await wallScreen.waitFor({ state: 'hidden', ...options })
      const all = (await getState()).filters
      log('group filter', all)
      assert.deepEqual([...all].sort(), [ids['source-seed'], ids['target-seed'], added.id].sort())
      await h.shot('M029-all-members-filter')
      await openWall()
      await button('成员', findCard(group)).click(options)
      const members = page.locator('.pcard-member-list')
      log('member names', await members.innerText(options))
      await button('source-seed', members).click(options)
      await wallScreen.waitFor({ state: 'hidden', ...options })
      const filtered = (await getState()).filters
      log('single member filter', filtered)
      assert.deepEqual(filtered, [ids['source-seed']])
      await h.shot('M029-single-member-filter')
    }
  )

  await run(
    'M028',
    'Local checkout with valid, absent, and binary charter; field preview and continued editing',
    async (log) => {
      await settings(ids.alpha)
      const facts = page.locator('.wb-config-facts')
      await ready(facts)
      const values = await facts.innerText(options)
      log('local charter fields', values)
      assert(
        [
          'Alpha Charter',
          'Fixture benchmark',
          'Fixture direction',
          'Synthetic Owner',
          'synthetic-chat',
          'Original brief'
        ].every((v) => values.includes(v))
      )
      const after = git(rootFor('alpha'), 'show', 'main:.bw/project.toml')
      assert(after.includes('Fixture direction'))
      log('independent checkout read', {
        branch: git(rootFor('alpha'), 'branch', '--show-current'),
        committed: after
      })
      await h.shot('M028-valid-charter')
      await button('编辑项目信息').click(options)
      const brief = page.locator('#config-brief')
      await brief.fill(saved, options)
      await close.click(options)
      await ready(button('继续编辑'))
      log('unsaved modal', await page.getByRole('dialog').last().innerText(options))
      await h.shot('M028-unsaved-with-draft')
      await button('继续编辑').click(options)
      const draft = await brief.inputValue(options)
      log('continued draft', draft)
      assert.equal(draft, saved)
      await button('撤销修改').click(options)
      await page.waitForFunction(
        () =>
          document.querySelector('#config-brief')?.value === 'Original brief' ||
          !document.querySelector('#config-brief'),
        null,
        options
      )
      await closeSettings()
      await settings(ids.beta)
      await ready(facts)
      const absent = await facts.innerText(options)
      log('missing charter facts', absent)
      assert(!existsSync(charterFor('beta')) && absent.includes('—'))
      await h.shot('M028-missing-charter')
      await closeSettings()
      await settings(ids.bad)
      await page.waitForFunction(
        () =>
          document.body.innerText.includes('部分墙卡信息未更新') ||
          document.body.innerText.includes('名片不是文本文件'),
        null,
        options
      )
      const failed = await ui(page)
      log('binary charter diagnostic', {
        wall: failed.text.split('\n').filter((l) => /未更新|无法|失败|名片不是|名片不可读/.test(l)),
        factsCount: await facts.count(),
        bytes: [...readFileSync(charterFor('bad'))]
      })
      assert.equal(await facts.count(), 0)
      await h.shot('M028-binary-charter')
      await closeSettings()
    }
  )

  await run(
    'M159',
    'Existing local Git charter save and independent byte comparison; remote review outside this run',
    async (log) => {
      await settings(ids.alpha)
      const before = readFileSync(charterFor('alpha'), 'utf8')
      const edit = button('编辑项目信息')
      if (await edit.isVisible()) {
        await edit.click(options)
      }
      await page.locator('#config-brief').fill(saved, options)
      await button('保存').click(options)
      const overlay = page.getByLabel('确认项目信息变更')
      const preview = await overlay.innerText(options)
      log('save preview', preview)
      assert(preview.includes(saved))
      await h.shot('M159-save-preview')
      await button('确认保存').click(options)
      const facts = page.locator('.wb-config-facts')
      await ready(facts.getByText(saved, { exact: true }))
      const after = readFileSync(charterFor('alpha'), 'utf8')
      const checkout = git(rootFor('alpha'), 'show', 'HEAD:.bw/project.toml')
      log('independent local readback', {
        before,
        after,
        checkout,
        branch: git(rootFor('alpha'), 'branch', '--show-current'),
        dirty: git(rootFor('alpha'), 'status', '--short'),
        diff: git(rootFor('alpha'), 'diff', '--', '.bw/project.toml'),
        facts: await facts.innerText(options)
      })
      await h.shot('M159-local-saved')
      assert.equal(after, before.replace('Original brief', saved))
      assert.equal(checkout, valid.trim())
      await closeSettings()
    }
  )

  await run(
    'M024',
    'Project-wall add entry with native picker result injected, Git and ordinary local folders',
    async (log) => {
      await openWall()
      const add = async (name) => {
        await page.locator('[data-workbench-onboard]').click(options)
        const expectedStayOnWall = name === 'picked-git'
        const picker = await localPick(name, expectedStayOnWall)
        log(`${name} native add entry`, picker)
        if (!picker.injected) {
          ctx.check('Native add entry uses expected project wall mode', false, picker)
          assert.equal(picker.stayOnProjectWall, expectedStayOnWall)
        }
        if (name === 'picked-folder') {
          await page.waitForFunction(
            (root) => {
              const s = window.__store.getState()
              return (
                s.repos.some(
                  (r) =>
                    r.path.replaceAll('\\', '/').toLowerCase() ===
                    root.replaceAll('\\', '/').toLowerCase()
                ) || s.activeModal === 'confirm-non-git-folder'
              )
            },
            rootFor(name),
            options
          )
          if ((await getState()).modal === 'confirm-non-git-folder') {
            const confirmation = page.getByRole('dialog').last()
            const approve = button(/^(作为文件夹打开|Open as Folder)$/, confirmation)
            await ready(approve)
            log('non-Git folder prompt', await confirmation.innerText(options))
            await h.shot('M024-folder-confirmation')
            await approve.click(options)
          }
        }
        return waitRegistered(name)
      }
      const snapshot = async () => ({
        ...(await page.evaluate(() => ({
          wall: !!document.querySelector('[data-screen="wall"]'),
          active: window.__store.getState().activeWorktreeId
        }))),
        tabs: (await getState()).tabs
      })
      const waitOpen = async (repoId) => {
        await page.waitForFunction(
          (id) => {
            const state = window.__store.getState()
            const active = state.activeWorktreeId
            return (
              state.activeModal === 'none' &&
              !document.querySelector('[data-screen="wall"]') &&
              state.worktreesByRepo[id]?.some((worktree) => worktree.id === active) &&
              state.tabsByWorktree[active]?.length > 0
            )
          },
          repoId,
          options
        )
        return snapshot()
      }
      const before = await snapshot()
      log('before add', before)
      const project = await add('picked-git')
      await page.waitForFunction(
        () => window.__store.getState().activeModal === 'none',
        null,
        options
      )
      const registered = await snapshot()
      const projectCardVisible = await cardOf(project.id)
        .waitFor({ state: 'visible', ...options })
        .then(
          () => true,
          () => false
        )
      log('first Git registration stayed on wall', { ...registered, project, projectCardVisible })
      await h.shot('M024-git-registered')
      const stayed =
        registered.wall &&
        projectCardVisible &&
        registered.active === before.active &&
        JSON.stringify(registered.tabs) === JSON.stringify(before.tabs) &&
        project.kind === 'git' &&
        (project.executionHostId ?? 'local') === 'local' &&
        (project.runtimeEnvironmentId ?? null) === null
      ctx.check('First Git registration stays on the wall without opening a preset shell', stayed)
      assert.ok(stayed)
      if (config.M024?.allowShellActivation !== true) {
        return `${remaining.M024} Folder admission, settings and card navigation require explicit isolated shell opt-in (M024.allowShellActivation).`
      }
      const folder = await add('picked-folder')
      const openedFolder = await waitOpen(folder.id)
      log('after folder registration', openedFolder)
      await h.shot('M024-folder-open-after-registration')
      await openWall()
      log('persistent registration fields', {
        project,
        folder,
        gitText: await cardOf(project.id).innerText(options),
        folderText: await cardOf(folder.id).innerText(options)
      })
      assert.equal(folder.kind, 'folder')
      assert.equal(folder.executionHostId ?? 'local', 'local')
      assert.equal(folder.runtimeEnvironmentId ?? null, null)
      const folderCard = cardOf(folder.id)
      assert(await folderCard.locator('[data-workbench-open-overview]').isDisabled())
      const charterAction = folderCard.locator('[data-workbench-edit-charter]')
      log('ordinary folder controls', {
        overviewDisabled: await folderCard.locator('[data-workbench-open-overview]').isDisabled(),
        charterActionCount: await charterAction.count(),
        charterActionVisible: await charterAction.isVisible()
      })
      await settings(folder.id)
      const folderSettings = page.getByRole('complementary', nameMatch('picked-folder 项目设置'))
      await ready(folderSettings)
      log('ordinary folder settings', await folderSettings.innerText(options))
      assert.equal(await folderSettings.getByRole('heading', nameMatch('项目信息')).count(), 0)
      assert.equal(await button('编辑项目信息', folderSettings).count(), 0)
      await h.shot('M024-folder-no-charter')
      if (await close.isVisible()) {
        await closeSettings()
      }
      const prior = await getState()
      assert.equal(prior.active, openedFolder.active)
      await cardOf(project.id).locator('button.pcard-name').click(options)
      await wallScreen.waitFor({ state: 'hidden', ...options })
      const after = await getState()
      log('opening project worktree and tabs', {
        before: { active: prior.active, tabs: prior.tabs },
        after: { active: after.active, tabs: after.tabs, filters: after.filters },
        root: project.path
      })
      await h.shot('M024-project-open')
      assert.deepEqual(after.filters, [project.id])
      if (after.active && after.active !== prior.active) {
        assert.equal(
          path.resolve(after.active.split('::').at(-1)).toLowerCase(),
          path.resolve(project.path).toLowerCase()
        )
      }
      log('active worktree changed on wall-card click', after.active !== prior.active)
      log(
        'new tabs during wall-card click',
        Object.values(after.tabs).reduce((a, b) => a + b, 0) -
          Object.values(prior.tabs).reduce((a, b) => a + b, 0)
      )
      assert.equal(
        after.active,
        prior.active,
        'Wall card automatically activated a different worktree'
      )
    }
  )

  await run(
    'M141',
    'Same-display-name synthetic projects on one local host; cancel and remove chosen registration while preserving both directories',
    async (log) => {
      await openWall()
      const one = cardOf(ids['same-one'])
      const two = cardOf(ids['same-two'])
      await ready(one)
      await ready(two)
      const openRemove = async () => {
        const menus = one.locator('.pcard-actions > button[aria-haspopup="menu"]')
        await menus.last().click(options)
        await item(/^(删除项目|移除项目|Remove Project|移除项目…|Remove Project…)$/).click(options)
        const dialog = page.getByRole('dialog').last()
        await ready(dialog)
        return dialog
      }
      const initial = await openRemove()
      const prompt = await initial.innerText(options)
      log('selected identity prompt', prompt)
      await h.shot('M141-local-confirmation')
      assert(prompt.includes(sameName))
      assert(prompt.includes('same-one'))
      assert(!prompt.includes('same-two'))
      assert(/本机|本地|Local/.test(prompt))
      await button(/^(取消|Cancel)$/, initial).click(options)
      const before = await getState()
      log(
        'after cancellation',
        before.repos.filter((r) => r.displayName === sameName)
      )
      assert.equal(before.repos.filter((r) => r.displayName === sameName).length, 2)
      const dialog = await openRemove()
      await button(/^(删除|移除|Remove|确认移除)$/, dialog).click(options)
      await page.waitForFunction(
        (id) => !window.__store.getState().repos.some((r) => r.id === id),
        ids['same-one'],
        options
      )
      await one.waitFor({ state: 'hidden', ...options })
      await ready(two)
      const after = await getState()
      const files = ['same-one', 'same-two'].map((n) => ({
        name: n,
        content: readFileSync(path.join(rootFor(n), 'marker.txt'), 'utf8'),
        git: git(rootFor(n), 'rev-parse', 'HEAD')
      }))
      log('remaining registration and preserved files', {
        registration: after.repos.filter((r) => r.displayName === sameName),
        files
      })
      assert.deepEqual(
        after.repos.filter((r) => r.displayName === sameName).map((r) => r.id),
        [ids['same-two']]
      )
      for (const file of files) {
        assert.equal(file.content, `fixture ${file.name}\n`)
        assert.match(file.git, /^[a-f0-9]{40,64}$/)
      }
      await h.shot('M141-local-remaining')
    }
  )
}

export const wallCases = Object.fromEntries(
  Object.keys(remaining).map((id) => [id, (ctx) => survey(ctx, id)])
)
