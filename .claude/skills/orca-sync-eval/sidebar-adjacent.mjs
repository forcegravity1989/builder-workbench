import assert from 'node:assert/strict'
import { runCheck } from './sidebar-check.mjs'

export async function checkAdjacent(ctx, caseId, projects, fixtures, git) {
  const { page } = ctx
  const options = { timeout: 10000 }
  const buttons = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const toggler = (version) => buttons(`${version} 展开或收起`)
  const id = (name) => projects[0].trees.find((tree) => tree.path.endsWith(`/${name}`))?.id
  const row = (name) => page.locator(`[role=option][data-worktree-id=${JSON.stringify(id(name))}]`)
  const more = buttons(/^(显示另外 \d+ 个版本|收起更多版本)$/)
  const reveal = buttons(/显示当前项/)
  const versionRows = () =>
    page.locator('button[aria-label$=" 展开或收起"]').evaluateAll((els) =>
      els.map((el) => ({
        name: el.getAttribute('aria-label').split(' ')[0],
        expanded: el.getAttribute('aria-expanded'),
        shown: el.getBoundingClientRect().height > 0
      }))
    )
  const stateOf = (worktreeId) =>
    page.evaluate((id) => {
      const s = window.__store.getState()
      const tree = Object.values(s.worktreesByRepo)
        .flat()
        .find((t) => t.id === id)
      return {
        active: s.activeWorktreeId,
        binding: tree?.workbenchVersionBinding ?? null,
        tabs: (s.tabsByWorktree[id] ?? []).length
      }
    }, worktreeId)
  const waitForBinding = (worktreeId, version) =>
    page.waitForFunction(
      ({ id, version }) =>
        (Object.values(window.__store.getState().worktreesByRepo)
          .flat()
          .find((tree) => tree.id === id)?.workbenchVersionBinding?.version ?? null) === version,
      { id: worktreeId, version },
      options
    )
  const run = (id, fn) => {
    if (id !== caseId) {
      return
    }
    return runCheck(ctx, id, async (capture) => {
      const observed = {}
      await fn((name, value) => {
        observed[name] = value
        capture(observed)
      })
    })
  }
  if (
    await page
      .locator('[data-workbench-version-section] [role=button][aria-expanded=false]')
      .count()
  ) {
    await page
      .locator('[data-workbench-version-section] [role=button][aria-expanded=false]')
      .first()
      .click(options)
  }
  await more.waitFor({ state: 'visible', ...options })
  await run('M043', async (observe) => {
    const preview = await versionRows()
    if ((await more.getAttribute('aria-expanded')) === 'false') {
      await more.click(options)
    }
    const all = await versionRows()
    const history = git(
      fixtures[0].root,
      'log',
      '--format=%cI %s',
      '--name-status',
      '--',
      '.bw/planning'
    )
    observe('ordering', { preview, all, history })
    await ctx.shot('M043-order')
    const actual = all.filter((x) => x.shown).map((x) => x.name)
    assert.deepEqual(actual, ['v0.969', 'v0.970', 'v0.989', 'v0.986', 'v0.987', 'v0.990', 'v0.999'])
    assert(history.includes('2026-10-05'))
  })
  await run('M042', async (observe) => {
    if ((await more.getAttribute('aria-expanded')) === 'true') {
      await more.click(options)
    }
    assert.equal(await toggler('v0.990').count(), 0)
    await more.click(options)
    if ((await toggler('v0.990').getAttribute('aria-expanded')) === 'false') {
      await toggler('v0.990').click(options)
    }
    await row('alpha-bound').click(options)
    assert.equal((await stateOf(id('alpha-bound'))).active, id('alpha-bound'))
    await toggler('v0.990').click(options)
    await more.click(options)
    const collapsed = {
      more: await more.getAttribute('aria-expanded'),
      version: await toggler('v0.990').count(),
      worktree: await row('alpha-bound').count()
    }
    observe('collapsed while active', collapsed)
    assert.deepEqual(collapsed, { more: 'false', version: 0, worktree: 0 })
    await ctx.shot('M042-hidden')
    await reveal.click(options)
    await row('alpha-bound').waitFor({ state: 'visible', ...options })
    const reopened = {
      more: await more.getAttribute('aria-expanded'),
      version: await toggler('v0.990').getAttribute('aria-expanded'),
      state: await stateOf(id('alpha-bound')),
      row: await row('alpha-bound').boundingBox()
    }
    observe('located and expanded', reopened)
    await ctx.shot('M042-reveal')
    assert.equal(reopened.more, 'true')
    assert.equal(reopened.version, 'true')
    assert.equal(reopened.state.active, id('alpha-bound'))
    assert(reopened.row)
  })
  await run('M044', async (observe) => {
    const normal = 'alpha-normal'
    const tree = id(normal)
    const menu = async (name) => {
      await row(normal).click({ button: 'right', ...options })
      const root = page.getByRole('menu').first()
      observe(`${name} menu`, await root.innerText(options))
      await root.getByRole('menuitem', { name, exact: true }).click(options)
    }
    const choose = async (selector, entry) => {
      const select = page.locator(selector)
      await select.press('Enter', options)
      await page
        .getByRole('option', { name: entry, exact: typeof entry === 'string' })
        .press('Enter', options)
    }
    const save = async (version) => {
      await buttons('保存绑定').press('Enter', options)
      await page.getByRole('dialog').waitFor({ state: 'hidden', ...options })
      await waitForBinding(tree, version)
      observe(`readback ${version}`, await stateOf(tree))
    }
    const openGoalDirectory = async (version) => {
      const control = toggler(version)
      if ((await control.count()) === 0 && (await more.getAttribute('aria-expanded')) === 'false') {
        await more.click(options)
      }
      await control.waitFor({ state: 'visible', ...options })
      if ((await control.getAttribute('aria-expanded')) === 'false') {
        await control.click(options)
      }
      observe('opened version', { version, overflow: await more.getAttribute('aria-expanded') })
      const directory = buttons(`${version} G1 目标目录展开或收起`)
      await directory.waitFor({ state: 'visible', ...options })
      if ((await directory.getAttribute('aria-expanded')) === 'false') {
        await directory.click(options)
      }
      return row(normal)
    }
    const initial = await stateOf(tree)
    assert.equal(initial.binding, null)
    assert.equal(initial.tabs, 0)
    await menu('绑定版本…')
    await choose('#wb-bind-version', 'v0.989')
    await choose('#wb-bind-goal', /合成版面目标/)
    await ctx.shot('M044-bind')
    await save('v0.989')
    await (await openGoalDirectory('v0.989')).waitFor({ state: 'visible', ...options })
    assert.equal((await stateOf(tree)).tabs, 0)
    await menu('更改版本绑定…')
    await choose('#wb-bind-version', 'v0.986')
    await choose('#wb-bind-goal', /合成版面目标/)
    await save('v0.986')
    const located = await (
      await openGoalDirectory('v0.986')
    ).evaluate(
      (el) => ({ section: el.dataset.worktreeSectionKey, text: el.innerText }),
      null,
      options
    )
    observe('rebound sidebar row', located)
    assert.match(located.section, /v0\.986/)
    await ctx.shot('M044-rebound')
    await menu('解除版本绑定')
    await waitForBinding(tree, null)
    const detached = await stateOf(tree)
    observe('unbind readback', detached)
    assert.equal(detached.tabs, 0)
    assert.equal(detached.binding, null)
  })
}
