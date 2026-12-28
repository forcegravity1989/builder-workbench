import assert from 'node:assert/strict'

export async function exerciseWallOverview({
  page,
  options,
  nameMatch,
  cardOf,
  ids,
  ready,
  openWall,
  run,
  h
}) {
  const alpha = cardOf(ids.alpha)
  const omitGuide = async () => {
    const skip = page.locator('[data-contextual-tour-skip]')
    if (await skip.isVisible()) {
      await skip.click(options)
    }
  }
  const overview = async () => {
    await omitGuide()
    await alpha.locator('[data-workbench-open-overview]').click(options)
    await ready(page.locator('.wb-overview-with-settings'))
    await omitGuide()
  }
  await run(
    'M032',
    'Real Electron renderer viewport widths, wall, local overview, foldable charter and scoreboard',
    async (log) => {
      const controls = ['最小化', '最大化', '关闭']
      const measure = async (screen, heading) => {
        const geometry = await page.evaluate(
          ({ heading, controls }) => {
            const target = document.querySelector(heading)
            const rect = (element) => {
              if (!element) {
                return null
              }
              const { left, right, top, bottom, width } = element.getBoundingClientRect()
              return { left, right, top, bottom, width }
            }
            return {
              outerWidth,
              innerWidth,
              heading: rect(target),
              controls: controls.map((name) => ({
                name,
                rect: rect(document.querySelector(`button[aria-label="${name}"]`))
              }))
            }
          },
          { heading, controls }
        )
        log(screen, geometry)
        assert(geometry.heading?.width > 0)
        const visible = geometry.controls.filter((control) => control.rect?.width > 0)
        assert(visible.length >= 2)
        for (const { rect } of visible) {
          const title = geometry.heading
          assert(
            title.right <= rect.left ||
              title.left >= rect.right ||
              title.top >= rect.bottom ||
              title.bottom <= rect.top,
            'Page heading intersects a window control'
          )
        }
      }
      for (const width of [1320, 920]) {
        await page.setViewportSize({ width, height: 790 })
        await page.waitForFunction((expected) => innerWidth === expected, width, options)
        log(`renderer viewport ${width}`, page.viewportSize())
        await openWall()
        await omitGuide()
        await measure(`wall ${width}`, '.wb-wall-page .page-head h1')
        await h.shot(`M032-wall-${width}`)
        await overview()
        await measure(`overview ${width}`, '.wb-overview-with-settings .page-head h1')
        const card = page.locator('#project-card')
        const toggle = card.locator('.card-toggle')
        await ready(toggle)
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
        await toggle.click(options)
        await ready(card.getByText('Original brief', { exact: true }))
        log(`expanded charter ${width}`, await card.innerText(options))
        await h.shot(`M032-overview-${width}`)
        await toggle.click(options)
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
        assert.equal(await card.locator('.detail-grid').count(), 0)
        const milestones = page.locator('.wb-ml')
        await ready(milestones)
        log(`milestones ${width}`, (await milestones.innerText(options)).slice(0, 2000))
        {
          await ready(milestones.getByText('Synthetic formal milestone', { exact: false }))
          log(`formal milestone ${width}`, (await milestones.innerText(options)).slice(0, 2000))
        }
        const scoreboard = page.getByRole('region', nameMatch('记分牌'))
        await ready(scoreboard)
        await scoreboard.scrollIntoViewIfNeeded(options)
        await omitGuide()
        log(`scoreboard ${width}`, (await scoreboard.innerText(options)).slice(0, 2000))
        await h.shot(`M032-scoreboard-${width}`)
      }
    }
  )
  await run(
    'M030',
    'Local wall-card return and refresh with missing-version material',
    async (log) => {
      await openWall()
      await omitGuide()
      const capture = async (label) => {
        const card = await alpha.innerText(options)
        log(label, card)
        assert.equal(await alpha.locator('.pcard-release').count(), 1)
        assert.match(card, /计划[\s\S]*任务[\s\S]*验收/)
        return card
      }
      await capture('initial wall card')
      await overview()
      await openWall()
      await capture('wall card immediately after returning')
      const refresh = page.locator('[data-workbench-refresh]')
      await refresh.click(options)
      await capture('wall card immediately after refresh')
      await page.waitForFunction(
        () => !document.querySelector('[data-workbench-refresh]')?.disabled,
        null,
        options
      )
      await capture('wall card after refresh')
      {
        await alpha
          .getByText('正在读取版本…', { exact: true })
          .waitFor({ state: 'hidden', timeout: 18000 })
        await capture('wall card after the reading label cleared')
      }
      await h.shot('M030-local-missing-version')
    }
  )
}
