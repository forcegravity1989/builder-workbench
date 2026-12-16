import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  prepareCycle,
  alternate,
  button,
  olderGoal,
  parsePath,
  rel,
  version
} from './cycle-fixture.mjs'
import { requireFixture, until } from './support.mjs'

async function verify(ctx, label, action) {
  ctx.step(label)
  try {
    await action({
      page: ctx.page,
      check: (name, actual) => ctx.check(name, true, actual),
      shot: ctx.shot
    })
  } catch (error) {
    if (error.code === 'ERR_ASSERTION') {
      ctx.check(label, false, {
        operator: error.operator,
        site: error.stack?.match(/cycle-cases\.mjs:\d+:\d+/)?.[0]
      })
      await ctx.shot(`${label} · 断言失败`)
      return
    }
    await ctx.shot(`${label} · 中断`)
    throw error
  }
}

export const cycleCases = {
  M051: (ctx) =>
    verify(ctx, '计划目标编辑、持久化与版本隔离', async ({ page, check, shot }) => {
      const { f, repo, planId, openPlan, out } = await prepareCycle(ctx, { needsAlternate: true })
      await openPlan()
      const goalCard = page.locator('[data-goal-id="local-goal"]')
      const openGoal = async () => {
        await goalCard.waitFor()
        if ((await goalCard.locator('.g3-goal-toggle').getAttribute('aria-expanded')) !== 'true') {
          await button(goalCard, '展开 G1').click()
        }
      }
      const title = '1090 计划目标修改后'
      const owner = '1090 验证负责人'
      const criterion = '1090 保存后标准'
      const updated = () => goalCard.getByText(title, { exact: true })
      await openGoal()
      await button(goalCard, '编辑目标').click()
      await goalCard.getByRole('textbox', { name: 'G1 目标', exact: true }).fill(title)
      await goalCard.getByRole('textbox', { name: 'G1 负责人', exact: true }).fill(owner)
      await goalCard.getByRole('textbox', { name: '验收标准', exact: true }).fill(criterion)
      await button(goalCard, '结束编辑目标').click()
      const planFile = path.join(parsePath(planId), rel, 'data.json')
      const persisted = await until(() => {
        const doc = JSON.parse(readFileSync(planFile, 'utf8'))
        const goal = doc.goals[0]
        return goal.title === title && goal.owner === owner && goal.acceptance === criterion && doc
      }, 9500)
      assert.deepEqual(persisted.minutes, f.doc.minutes)
      check('目标、负责人、验收标准自动写回工作树且保留已确认纪要', {
        planFile,
        goal: persisted.goals[0],
        minutes: persisted.minutes
      })
      await shot('M051-saved-plan')
      await openPlan(alternate)
      await page.getByText(olderGoal, { exact: true }).last().waitFor()
      await page.getByText('另一版本隔离纪要', { exact: true }).waitFor()
      assert.equal(await updated().count(), 0)
      await shot('M051-other-version')
      await openPlan()
      await openGoal()
      await updated().waitFor()
      await goalCard.getByText(owner, { exact: true }).waitFor()
      await goalCard.getByText(criterion, { exact: true }).waitFor()
      await page.getByText('本地固定纪要', { exact: true }).waitFor()
      assert.equal(await page.getByText('另一版本隔离纪要', { exact: true }).count(), 0)
      await shot('M051-returned-plan')
      check('切到 v0.991 再回 v0.990，各显示自身的目标和纪要', {
        tested: [version, alternate],
        title,
        owner,
        criterion
      })
      const isolatedProfile = path.resolve(ctx.config.output, 'profile')
      requireFixture(
        Number(
          readFileSync(path.join(isolatedProfile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]
        ) === ctx.config.port,
        '模型 CLI 需要同一批次隔离 profile'
      )
      const env = {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => !/^ORCA_|TOKEN|API_?KEY|PASSWORD|CREDENTIAL|SECRET|PAIRING/i.test(key)
          )
        ),
        ORCA_USER_DATA_PATH: isolatedProfile,
        ORCA_DEV_USER_DATA_PATH: isolatedProfile,
        WORKBENCH_SHELL: '1'
      }
      const cliPath = path.join(ctx.config.target, 'out/cli/index.js')
      const scope = [
        '--repo-id',
        repo.id,
        '--worktree-id',
        planId,
        '--host-id',
        'local',
        '--workflow',
        'plan',
        '--version',
        version,
        '--json'
      ]
      const cli = (action, args = []) =>
        execFileSync(process.execPath, [cliPath, 'bw', 'materials', action, ...scope, ...args], {
          cwd: parsePath(planId),
          env,
          encoding: 'utf8',
          timeout: 8500,
          stdio: ['ignore', 'pipe', 'pipe']
        })
      const rawBefore = readFileSync(planFile, 'utf8')
      const revision = `sha256:${createHash('sha256').update(rawBefore).digest('hex')}`
      const modelBefore = cli('read')
      assert.ok(modelBefore.includes(revision) && modelBefore.includes(title), modelBefore)
      const modified = JSON.parse(rawBefore)
      modified.minutes.consensus[0] = '由模型改写的隔离纪要'
      const input = path.join(out, 'M051-model-mutation.json')
      writeFileSync(input, JSON.stringify(modified, null, 2))
      let refusal
      try {
        refusal = cli('save', ['--expected-revision', revision, '--input', input])
      } catch (error) {
        refusal = [error.stdout, error.stderr].filter(Boolean).join('\n')
      }
      assert.match(refusal, /forbidden/)
      assert.match(refusal, /minutes\.confirmed/)
      assert.equal(readFileSync(planFile, 'utf8'), rawBefore)
      check('真实模型 CLI 改写已确认纪要被拒绝，文件字节没有变化', { revision, refused: true })
      requireFixture(false, '关联真实任务和固定回顾仍需验证')
    }),
  M052: (ctx) =>
    verify(ctx, '计划、验收和配置指标原生会话草稿', async ({ page, check, shot }) => {
      const { f, planId, acceptId, openPlan, openAccept } = await prepareCycle(ctx, {
        forDrafts: true
      })
      const defaultAgent = await page.evaluate(async () => {
        const s = window.__store.getState()
        const before = s.settings?.defaultTuiAgent
        const requested = before === 'claude' ? 'codex' : 'claude'
        await s.updateSettings({
          defaultTuiAgent: requested,
          agentDefaultSurface: 'chat',
          nativeChatProviders: { ...s.settings?.nativeChatProviders, [requested]: true }
        })
        return { before, requested, after: window.__store.getState().settings?.defaultTuiAgent }
      })
      assert.equal(defaultAgent.after, defaultAgent.requested)
      assert.notEqual(defaultAgent.before, defaultAgent.after)
      check('通过隔离设置的产品接口更换默认智能体', defaultAgent)
      const composer = page
        .locator('[data-native-chat-composer-scope] [contenteditable=true]:visible')
        .last()
      const take = async (target, name, worktree) => {
        ctx.step(`${name}：点击板面入口`)
        await button(page, name).click()
        ctx.step(`${name}：等待原生输入区`)
        await composer.waitFor({ timeout: 10000 })
        const expectedSkill = {
          plan: 'week-planning',
          acceptance: 'version-acceptance',
          metrics: 'metrics-refresh'
        }[target]
        const match = page
          .locator('[data-native-chat-composer-scope] [contenteditable=true]:visible', {
            hasText: `${expectedSkill}/SKILL.md`
          })
          .last()
        const read = () => match.innerText()
        ctx.step(`${name}：等待 ${expectedSkill} 草稿`)
        await match.waitFor({ timeout: 30000 })
        const draft = await read()
        assert.ok(draft.includes(`${expectedSkill}/SKILL.md`))
        const state = await page.evaluate(() => {
          const s = window.__store.getState()
          const id = s.activeWorktreeId
          return {
            id,
            branch: Object.values(s.worktreesByRepo ?? {})
              .flat()
              .find((worktree) => worktree.id === id)?.branch
          }
        })
        if (worktree) {
          assert.equal(state.id, worktree)
        } else {
          assert.equal(state.branch, 'refs/heads/bw/metrics-refresh')
        }
        await match.press('End')
        await page.keyboard.insertText(' 1090-edit-check')
        assert.ok((await read()).includes('1090-edit-check'))
        check(`${target} 草稿自动置入技能和对象，可编辑`, {
          worktreeId: state.id,
          expectedSkill,
          edited: true
        })
        await shot(`M052-${target}`)
      }
      await openPlan()
      await take('plan', '开始计划', planId)
      await openAccept()
      await take('acceptance', '开始验收', acceptId)
      writeFileSync(path.join(parsePath(planId), rel, 'data.json'), f.raw)
      await openPlan()
      await take('metrics', '配置指标')
      requireFixture(false, '真实会话手动发送仍需验证')
    }),
  M054: (ctx) =>
    verify(ctx, '计划与验收板面批注交互', async ({ page, check, shot }) => {
      const { openPlan, openAccept } = await prepareCycle(ctx, {})
      const panel = page.locator('[aria-label="板面批注窗"]')
      const pop = page.getByRole('dialog', { name: /^对象批注/ })
      const add = () => panel.getByRole('button', { name: '添加板面级批注' }).click()
      const fill = (value) => pop.getByRole('textbox', { name: '批注内容' }).fill(value)
      const save = () => button(pop, '添加').click()
      await openPlan()
      await page.keyboard.press('Alt+a')
      await panel.waitFor()
      await add()
      await fill('1090 计划保留批注')
      await save()
      const pNote = panel.getByText('1090 计划保留批注', { exact: true })
      await pNote.waitFor()
      await add()
      await fill('计划未提交编辑')
      await page.keyboard.press('Escape')
      await pop.waitFor({ state: 'hidden' })
      await pNote.waitFor()
      await page.keyboard.press('Alt+a')
      await panel.waitFor({ state: 'hidden' })
      await page.keyboard.press('Alt+a')
      await pNote.waitFor()
      check('计划 Alt+A 进出，Esc 只关闭弹窗并保留已录入批注', true)
      await shot('M054-plan')
      await openAccept()
      await page.getByRole('button', { name: /^批注模式/ }).waitFor({ timeout: 10000 })
      await page.keyboard.press('Alt+a')
      await panel.waitFor()
      assert.equal(await pNote.count(), 0)
      await add()
      await fill('1090 验收保留批注')
      await save()
      const aNote = panel.getByText('1090 验收保留批注', { exact: true })
      await aNote.waitFor()
      await add()
      await fill('验收未提交编辑')
      await page.keyboard.press('Escape')
      await pop.waitFor({ state: 'hidden' })
      await aNote.waitFor()
      await page.keyboard.press('Alt+a')
      await panel.waitFor({ state: 'hidden' })
      const goalCard = page.locator('[data-goal-id="local-goal"]')
      const toggle = goalCard.locator('button.acc-goal-toggle')
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
        await toggle.click()
      }
      await page.keyboard.press('Alt+a')
      await panel.waitFor()
      const criterion = goalCard.locator('.acc-acceptance[data-annotate-kind="acceptance"]')
      await criterion.getByText('核对本地结果', { exact: true }).click()
      await pop.getByText('G1 · 验收标准', { exact: true }).waitFor()
      await fill('1090 标准对象批注')
      await save()
      const cNote = panel.getByText('1090 标准对象批注', { exact: true })
      await cNote.waitFor()
      await page.keyboard.press('Alt+a')
      await panel.waitFor({ state: 'hidden' })
      const badge = criterion.getByRole('button', {
        name: 'G1 · 验收标准 的批注 1 条',
        exact: true
      })
      await badge.click()
      await cNote.waitFor()
      check('验收标准的批注定位到 G1，退出后可从该标准的角标回读', true)
      await shot('M054-criteria')
      await shot('M054-acceptance')
      await openPlan()
      if (!(await panel.isVisible())) {
        await page.keyboard.press('Alt+a')
      }
      await pNote.waitFor()
      assert.equal(await aNote.count(), 0)
      check('计划与验收的批注在切屏后各自保留，验收 Esc 只关弹窗', true)
      if (await panel.isVisible()) {
        await page.keyboard.press('Alt+a')
      }
      requireFixture(false, '发送成功后的清理与从批注反向定位验收标准仍需验证')
    }),
  M055: (ctx) =>
    verify(ctx, '标题栏与会话栏拖放、收折', async ({ page, check, shot }) => {
      const { openPlan } = await prepareCycle(ctx, {})
      await openPlan()
      const divider = page.locator('.vc-split[role=separator]:visible').first()
      const collapse = button(page, '收折会话栏')
      const expand = button(page, '展开会话栏')
      const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
      const dragRegion = await page.locator('.vc-board-titlebar').evaluate((el) => ({
        region: getComputedStyle(el).getPropertyValue('-webkit-app-region'),
        width: el.getBoundingClientRect().width,
        height: el.getBoundingClientRect().height,
        interactive: [...el.querySelectorAll('button')].map((button) => ({
          name: button.getAttribute('aria-label'),
          region: getComputedStyle(button).getPropertyValue('-webkit-app-region')
        }))
      }))
      assert.equal(dragRegion.region, 'drag')
      assert.ok(dragRegion.width > 0 && dragRegion.height > 0)
      check('标题栏保留 Electron 拖动区域', { viewport, ...dragRegion })
      const before = await divider.boundingBox()
      assert.ok(before)
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
      await page.mouse.down()
      await page.mouse.move(
        before.x + (before.x > viewport.width * 0.7 ? -90 : 90),
        before.y + before.height / 2,
        { steps: 8 }
      )
      await page.mouse.up()
      const after = await divider.boundingBox()
      assert.ok(Math.abs(after.x - before.x) > 25)
      check('实际拖动分隔条改变栏宽', { before, after })
      await collapse.click()
      await expand.waitFor()
      await divider.waitFor({ state: 'hidden' })
      await shot('M055-collapsed')
      await expand.click()
      await divider.waitFor()
      const restored = await divider.boundingBox()
      assert.ok(Math.abs(restored.x - after.x) <= 2)
      check('顶部按钮可点击，重新展开保留拖动后的栏宽', { after, restored })
      await shot('M055-restored')
      requireFixture(false, '原生窗口位置变化仍需验证')
    }),
  M061: (ctx) =>
    verify(ctx, '发布状态与历史归档失败提示', async ({ page, check, shot }) => {
      const { openPlan, openAccept, acceptance, acceptFile } = await prepareCycle(ctx, {
        needsAlternate: true
      })
      const archive = page.locator('section[aria-label="归档 PR 及发版本"]')
      await openAccept()
      await archive.getByText('未发布', { exact: true }).waitFor()
      assert.equal(await archive.locator('.acc-release-url').count(), 0)
      check('没有发布引用时显示未发布', await archive.innerText())
      await shot('M061-no-release-ref', archive)
      await openPlan(alternate)
      const historical = 'github.com/isolated-history-fixture/missing-archive-repo'
      const workflow = {
        stage: 'archive',
        updatedAt: '2026-10-04T12:00:00Z',
        archivePr: { provider: 'github', repository: historical, number: 769901 },
        release: { tag: 'v0.990-isolated-readback' }
      }
      writeFileSync(acceptFile, `${JSON.stringify({ ...acceptance, workflow }, null, 2)}\n`)
      await openAccept()
      await archive.locator('.acc-release-status').getByText('状态未知', { exact: true }).waitFor()
      assert.equal(await archive.getByText('未发布', { exact: true }).count(), 0)
      assert.equal(await archive.getByText('未找到 Release', { exact: true }).count(), 0)
      assert.equal(await archive.locator('.acc-release-url').count(), 0)
      check('登记了标签但本地仓无法解析提供者时，发布状态显示未知', {
        fixture: workflow,
        visible: await archive.innerText()
      })
      await shot('M061-unreadable-release', archive)
      await button(archive, '#769901').click()
      const error = `未在已登记项目中找到归档仓库 ${historical}`
      await page.locator('summary').filter({ hasText: '验收操作未完成 · 查看详情' }).click()
      await page.getByText(error, { exact: false }).first().waitFor()
      await archive.waitFor()
      check('尝试打开历史归档时报告指定历史仓未登记，板面保持原地', {
        reported: error,
        currentSection: await archive.getAttribute('aria-label')
      })
      await shot('M061-missing-historical-repo')
      requireFixture(false, '真实历史原仓 PR、未找到 Release、已发布与发布页跳转仍需验证')
    })
}
