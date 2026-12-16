import assert from 'node:assert/strict'
import { runHelp, skipOnboarding, until } from './help-group-shell.mjs'

export const explore = (ctx) =>
  runHelp(ctx, 'M010', async ({ page, shot, record, setStep }) => {
    await skipOnboarding(page)
    setStep('从帮助菜单进入探索')
    const help = page.getByRole('button', { name: /^(帮助|Help)$/ })
    const activeModal = () => page.evaluate(() => window.__store.getState().activeModal)
    const dialogs = page.getByRole('dialog')
    await help.click()
    await page.getByRole('menuitem', { name: /^(探索|Explore) (BW|Monica)$/ }).click()
    assert.equal(await activeModal(), 'feature-wall')
    const dialog = dialogs.filter({
      has: page.getByRole('tab', { name: /^(工作旅程|Work journeys)$/ })
    })
    await dialog.getByRole('tab', { name: /^(工作旅程|Work journeys)$/ }).click()
    const rail = dialog.getByRole('navigation', { name: /^(工作旅程|Work journeys)$/ })
    record('旅程读数', { tab: await dialog.getByRole('tab', { selected: true }).innerText() })

    const journeys = [
      /^(明确方向|Agree on direction)$/,
      /^(制定版本计划|Plan a version)$/,
      /^(构建交付|Build and deliver)$/,
      /^(验收成果|Verify outcomes)$/,
      /^(查看效果|Review results)$/
    ]
    const select = async (label) => {
      const entry = rail.getByRole('button', { name: label })
      await entry.click()
      assert.equal(await entry.getAttribute('aria-current'), 'true')
      const heading = dialog.getByRole('heading', { name: label })
      await heading.waitFor()
      return heading.locator('xpath=../..')
    }
    const steps = (section) =>
      section.getByRole('list', { name: /^(旅程步骤|Journey steps)$/ }).getByRole('button')
    const pause = (section) => section.getByRole('button', { name: /^(暂停|Pause)$/ })
    setStep('明确方向的实录分章节播放')
    const direction = await select(journeys[0])
    const video = direction.locator('video')
    await video.waitFor()
    await until(() => video.evaluate((node) => node.readyState >= 2 && !node.error), 25000)
    const chapters = steps(direction)
    assert.equal(await chapters.count(), 4)
    const directionTimes = []
    for (const [index, expected] of [0, 6.334, 53.293, 75.058].entries()) {
      await chapters.nth(index).click()
      await until(() =>
        video.evaluate(
          (node, time) => !node.seeking && Math.abs(node.currentTime - time) < 0.3,
          expected
        )
      )
      assert.equal(await chapters.nth(index).getAttribute('aria-current'), 'step')
      directionTimes.push({
        title: await chapters.nth(index).innerText(),
        at: await video.evaluate((node) => node.currentTime)
      })
    }
    const play = direction.getByRole('button', { name: /^(播放|Play)$/ })
    await play.click()
    await pause(direction).waitFor()
    await until(() => video.evaluate((node) => !node.paused && node.currentTime > 75.1))
    await pause(direction).click()
    assert.ok(await video.evaluate((node) => node.paused && !node.error))
    await shot(dialog, '01-direction')
    record('旅程读数', {
      duration: await video.evaluate((node) => node.duration),
      chapters: directionTimes
    })

    for (let index = 1; index < journeys.length; index++) {
      setStep(`检查工作旅程 ${journeys[index].source}`)
      const section = await select(journeys[index])
      const chapters = steps(section)
      const count = await chapters.count()
      assert.ok(count > 1)
      await section.locator('.direction-demo-scene').waitFor()
      const actions = new Set()
      for (let chapter = 0; chapter < count; chapter++) {
        await chapters.nth(chapter).click()
        assert.equal(await chapters.nth(chapter).getAttribute('aria-current'), 'step')
        const action = await section.locator('p[aria-live=polite]').innerText()
        assert.ok(action.trim())
        actions.add(action)
      }
      assert.equal(actions.size, count)
      const demo = section.locator('.direction-demo-scene')
      await chapters.first().click()
      const before = await demo.innerText()
      await section.getByRole('button', { name: /^(顺序播放|Play in order)$/ }).click()
      await pause(section).waitFor()
      await until(
        async () =>
          (await demo.innerText()) !== before ||
          (await demo.locator('.direction-demo-cursor').count()) === 1,
        6000
      )
      await pause(section).click()
      await section.getByRole('button', { name: /^(继续播放|Resume)$/ }).waitFor()
      await shot(dialog, `0${index + 1}-journey`)
      record('旅程读数', { chapters: count, actions: Array.from(actions) })
    }

    setStep('建设中旅程和内容准备中功能有可见说明')
    const building = [
      [
        /^(持续维护|Maintain the project)\s+(建设中|In development)$/,
        /^(持续维护|Maintain the project)$/
      ],
      [/^(沉淀复用|Reuse what works)\s+(建设中|In development)$/, /^(沉淀复用|Reuse what works)$/]
    ]
    const statuses = []
    for (const [label, title] of building) {
      const entry = rail.getByRole('button', { name: label })
      await entry.click()
      assert.equal(await entry.getAttribute('aria-current'), 'true')
      const section = dialog.getByRole('heading', { name: title }).locator('xpath=../..')
      assert.equal(await section.locator('dd').count(), 2)
      assert.ok((await section.locator('dd').allTextContents()).every((copy) => copy.trim()))
      assert.equal(await section.getByRole('button', { name: /播放|Play/i }).count(), 0)
      statuses.push({
        label: await entry.innerText(),
        definition: await section.locator('dd').allTextContents()
      })
    }
    await shot(dialog, '06-building')
    await dialog.getByRole('tab', { name: /^(功能|Features)$/ }).click()
    await dialog.getByRole('button', { name: /^(项目墙与纳入|Project wall and intake)$/ }).click()
    await dialog
      .getByRole('button', {
        name: /^(纳入项目|Add a project)\s+(内容准备中|Content in preparation)$/
      })
      .click()
    const unfinished = dialog.getByRole('region', { name: /^(纳入项目|Add a project)$/ })
    const status = unfinished.getByText(/^(内容准备中|Content in preparation)$/)
    await status.waitFor()
    record('旅程读数', { journeys: statuses, feature: await status.innerText() })

    setStep('从方向介绍的相关功能进入真实项目墙')
    await dialog.getByRole('tab', { name: /^(工作旅程|Work journeys)$/ }).click()
    const introduction = await select(journeys[0])
    await introduction
      .getByRole('navigation', { name: /^(相关功能|Related features)$/ })
      .getByRole('button', { name: /^(项目墙|Project wall)$/ })
      .click()
    const feature = dialog.getByRole('region', { name: /^(项目墙|Project wall)$/ })
    const followAlong = feature.getByRole('button', { name: /^(在界面中跟做|Try it in BW)$/ })
    await followAlong.waitFor()
    const wall = page.locator('.wb-wall-page[data-screen=wall]')
    assert.equal(await wall.count(), 0, '探索打开时底下已有项目墙，无法证明入口发生真实跳转')
    await followAlong.click()
    await dialog.waitFor({ state: 'hidden' })
    await wall.getByRole('heading', { name: /项目墙/ }).waitFor()
    await wall
      .locator('.empty-center')
      .getByRole('button', { name: '添加项目', exact: true })
      .waitFor()
    assert.equal(await activeModal(), 'none')
    await shot(wall, '07-live-wall')
    record('旅程读数', { heading: await wall.getByRole('heading', { name: /项目墙/ }).innerText() })
    return '通过'
  })
