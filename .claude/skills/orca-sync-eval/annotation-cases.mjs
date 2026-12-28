import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

async function loadFormatter(target) {
  const { buildSync } = createRequire(path.join(target, 'package.json'))('esbuild')
  const { outputFiles } = buildSync({
    entryPoints: [path.join(target, 'src/shared/browser/annotations/browser-annotation-output.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm'
  })
  const code = Buffer.from(outputFiles[0].contents).toString('base64')
  const { formatBrowserAnnotationsAsMarkdown } = await import(`data:text/javascript;base64,${code}`)
  return formatBrowserAnnotationsAsMarkdown
}

const tokens = ['fix', 'change', 'question', 'approve']
const variants = [
  'Fix|修复',
  'Change|修改|变更',
  'Question|提问|问题',
  'Approve|认可|批准|通过|赞同'
]
const applyIntent = (container, index) =>
  container
    .locator('[data-slot=toggle-group-item]')
    .and(
      container.locator(
        variants[index]
          .split('|')
          .map((label) => `[aria-label="${label}"]`)
          .join(',')
      )
    )
    .click()
const guestEval = (web, script) =>
  web.evaluate((guest, code) => guest.executeJavaScript(code), script)
const label = (letter, i) => `${letter}-unique-${i}`
const body = (letter, i) => `Fixture ${letter} note ${i + 1}`

async function open(page, url, until) {
  const id = await page.evaluate((url) => {
    const s = window.__store.getState()
    return s.createBrowserTab(s.activeWorktreeId, url, { activate: true })?.id
  }, url)
  assert(id)
  const overlay = page.locator(`[data-browser-overlay-tab-id="${id}"]`)
  const web = overlay.locator('webview:visible')
  await web.waitFor()
  await until(
    async () =>
      await guestEval(
        web,
        "document.readyState === 'complete' && !!document.querySelector('#target1')"
      ).catch(() => false)
  )
  const pane = overlay.locator('[data-browser-page-pane-id]')
  const pageId = await pane.getAttribute('data-browser-page-pane-id')
  const tool = overlay.locator('[data-browser-standalone-annotate-button]')
  const notes = () =>
    page.evaluate((id) => window.__store.getState().browserAnnotationsByPageId[id] ?? [], pageId)
  const active = () =>
    guestEval(
      web,
      "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
    )
  const tray = page.locator('[data-slot=browser-annotation-tray]:visible')
  const header = tray.locator('button[aria-expanded]:not([aria-haspopup])')
  const close = async () => {
    await page.evaluate(
      (id) => window.__store.getState().closeBrowserTab(id, { reason: 'cleanup' }),
      id
    )
    await overlay.waitFor({ state: 'hidden' })
  }
  const stop = async () => {
    if (await active()) {
      await tool.click()
    }
    await until(async () => !(await active()))
  }
  const expand = async () => {
    if (!(await tray.isVisible())) {
      await overlay.locator('[data-browser-annotate-notes-chip]').click()
    }
    await tray.waitFor()
    if ((await header.getAttribute('aria-expanded')) === 'false') {
      await header.click()
    }
  }
  const capture = async (index, comment, intent, selectLength = 0) => {
    if (!(await active())) {
      await tool.click()
    }
    await until(active)
    const target = `#target${index + 1}`
    const point = await guestEval(
      web,
      `(() => {
      const element = document.querySelector(${JSON.stringify(target)});
      if (${selectLength}) {
        const range = document.createRange();
        range.setStart(element.firstChild, 0);
        range.setEnd(element.firstChild, ${selectLength});
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }
      const rect = element.getBoundingClientRect();
      return { x: rect.x + 15, y: rect.y + 10, selected: getSelection().toString() };
    })()`
    )
    const zoom = await web.evaluate((guest) => guest.getZoomFactor())
    await web.click({ position: { x: point.x * zoom, y: point.y * zoom } })
    const input = page.locator('#browser-annotation-comment')
    await input.waitFor()
    const dialog = page.getByRole('dialog').filter({ has: input })
    if (comment) {
      await input.fill(comment)
    }
    if (intent !== undefined) {
      await applyIntent(dialog, intent)
    }
    if (comment) {
      await dialog.getByRole('button', { name: /^(Add|添加)( |$)/i }).click()
      await input.waitFor({ state: 'hidden' })
    }
    return { point, input, dialog }
  }
  return { id, overlay, web, notes, active, capture, stop, close, tray, header, expand }
}

const fields = (notes) =>
  notes.map(({ id, comment, intent, createdAt, payload }) => ({
    id,
    comment,
    intent,
    createdAt,
    selector: payload.target.selector,
    url: payload.page.sanitizedUrl,
    selectedText: payload.target.selectedText
  }))

export async function runCases({ page, target, ids, until }, test) {
  const formatBrowserAnnotationsAsMarkdown = await loadFormatter(target)
  const server = createServer((req, res) => {
    const match = /^\/(a|b|review|locate)$/.exec(req.url)
    if (!match) {
      return res.writeHead(404).end()
    }
    const letter = match[1].toUpperCase()
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(
      `<!doctype html><meta charset=utf-8><title>Fixture ${
        letter
      }</title><style>body{margin:24px;font:16px system-ui}p{width:280px;margin:12px 0;padding:10px;background:#dae5f4}</style>` +
        `<h1>Fixture ${letter}</h1><main>${tokens
          .map((_, i) => `<p id="target${i + 1}">${label(letter, i)} with extra text</p>`)
          .join('')}</main>`
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = (path) => `http://127.0.0.1:${server.address().port}/${path}`
  const run = (id, action) => (ids.includes(id) ? test(id, action) : undefined)
  try {
    await run('M109', async (ctx) => {
      ctx.skip(
        'Cross-end intents and submission failure',
        'No actual share or cross-machine submission was exercised.'
      )
      ctx.skip(
        'Unsaved target draft across closing and reopening the review',
        'The local probe covers collapsing and expanding the tray.'
      )
      ctx.step('Save four consecutive annotation targets using the four review intents')
      const p = await open(page, url('review'), until)
      try {
        for (const [i] of tokens.entries()) {
          await p.capture(i, body('REVIEW', i), i)
        }
        const originals = fields(await p.notes())
        ctx.check(
          'Four targets and four distinct intents persist in selection order',
          originals.length === 4 &&
            originals.every(
              (note, i) =>
                note.comment === body('REVIEW', i) &&
                note.intent === tokens[i] &&
                note.selector.includes(`#target${i + 1}`)
            ),
          originals
        )
        await p.stop()
        await p.expand()
        ctx.check(
          'Earlier comments remain legible in the same tray',
          (await p.tray.innerText()).includes(body('REVIEW', 0)),
          await p.tray.innerText()
        )
        ctx.step('Collapse and reopen the tray with an unsaved annotation edit')
        const edit = p.tray.locator('[data-slot=annotation-edit]')
        await p.tray.getByRole('button', { name: /Edit annotation 1|编辑.*1/i }).click()
        const draft = 'Synthetic unsaved edit for target 1'
        await edit.locator('textarea').fill(draft)
        await applyIntent(edit, 2)
        await p.header.click()
        await edit.waitFor({ state: 'hidden' })
        await p.header.click()
        await edit.waitFor()
        const retained = {
          comment: await edit.locator('textarea').inputValue(),
          active: await edit
            .locator('[data-slot=toggle-group-item][data-state=on]')
            .getAttribute('aria-label')
        }
        ctx.check(
          'The same tray edit retains text and question intent after collapse and expand',
          retained.comment === draft && /Question|提问|问题/.test(retained.active),
          retained
        )
        await ctx.shot('retained desktop tray edit', p.tray)
        ctx.step('Save desktop annotation edit and compare stored identity')
        await edit.getByRole('button', { name: /^(Save|保存)$/i }).click()
        const edited = fields(await p.notes())
        const { comment: _comment, intent: _intent, ...before } = originals[0]
        const { comment, intent, ...after } = edited[0]
        ctx.check(
          'Edit preserves ID, locator and creation timestamp and changes only the chosen note',
          JSON.stringify(before) === JSON.stringify(after) &&
            Number.isFinite(Date.parse(after.createdAt)) &&
            comment === draft &&
            intent === 'question' &&
            JSON.stringify(edited.slice(1)) === JSON.stringify(originals.slice(1)),
          { originals, edited }
        )
        await ctx.shot('edited desktop annotation list', p.tray)
      } finally {
        await p.close()
      }
    })
    await run('M110', async (ctx) => {
      ctx.skip(
        'Locate, expand, scroll, highlight and unobstructed target',
        'The desktop tray exposes edit and delete for each note. This run did not exercise a real sharing surface.'
      )
      ctx.skip(
        'Copy UI and clipboard',
        'The system clipboard was left untouched. Checked the formatter using actual UI-captured notes.'
      )
      ctx.step('Capture two fixture notes then remove the first target from the DOM')
      const p = await open(page, url('locate'), until)
      try {
        await p.capture(0, body('LOCATE', 0), 1)
        await p.capture(1, body('LOCATE', 1), 0)
        await p.stop()
        const removed = await guestEval(
          p.web,
          "document.querySelector('#target1').remove(); !document.querySelector('#target1')"
        )
        await p.expand()
        const trayText = await p.tray.innerText()
        const actions = await p.tray
          .getByRole('button')
          .evaluateAll((buttons) =>
            buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)
          )
        ctx.check(
          'The first note remains readable after its element is removed',
          removed && trayText.includes(body('LOCATE', 0)) && trayText.includes(label('LOCATE', 0)),
          { removed, trayText, actions }
        )
        const notes = await p.notes()
        const output = formatBrowserAnnotationsAsMarkdown(notes)
        ctx.check(
          'The desktop formatter retains note order, body and page URL',
          notes.length === 2 &&
            output.indexOf(`**Feedback:** ${body('LOCATE', 0)}`) > 0 &&
            output.indexOf(`**Feedback:** ${body('LOCATE', 0)}`) <
              output.indexOf(`**Feedback:** ${body('LOCATE', 1)}`) &&
            output.includes(`**URL:** ${url('locate')}`),
          { output, notes: fields(notes) }
        )
        await ctx.shot('desktop note for removed target', p.tray)
      } finally {
        await p.close()
      }
    })
    await run('M162', async (ctx) => {
      ctx.skip(
        'Mixed-page output from the product send flow',
        'Notes belong to individual tabs. No destination was selected or submission attempted. The mixed-page formatter receives notes captured through the UI.'
      )
      const combined = []
      for (const letter of ['A', 'B']) {
        ctx.step(`Select fixture text and save a browser note for page ${letter}`)
        const p = await open(page, url(letter.toLowerCase()), until)
        try {
          const expected = label(letter, 0)
          const { point } = await p.capture(0, body(letter, 0), 2, expected.length)
          await p.stop()
          const notes = await p.notes()
          combined.push(...notes)
          ctx.check(
            `Page ${letter} captures the exact selected substring, source and comment`,
            point.selected === expected &&
              notes.length === 1 &&
              notes[0].payload.target.selectedText === expected &&
              notes[0].payload.page.sanitizedUrl === url(letter.toLowerCase()) &&
              notes[0].comment === body(letter, 0),
            { selection: point.selected, notes: fields(notes) }
          )
          await p.expand()
          await ctx.shot(`saved browser note from page ${letter}`, p.tray)
          const send = p.tray.locator('[data-send-notes-slot] button[aria-haspopup=menu]')
          await send.click()
          const prompt = await until(() =>
            page.evaluate(() => {
              const mode = window.__store.getState().agentSendPopoverTargetMode
              return mode?.source === 'browser-annotations' ? mode.prompt : null
            })
          )
          ctx.check(
            `The Send picker prepares the selected text, comment and source for page ${letter}`,
            prompt.includes(`**Selected text:** "${expected}"`) &&
              prompt.includes(`**URL:** ${url(letter.toLowerCase())}`) &&
              prompt.includes(`**Feedback:** ${body(letter, 0)}`),
            { prompt }
          )
          await page.keyboard.press('Escape')
        } finally {
          await p.close()
        }
      }
      const output = formatBrowserAnnotationsAsMarkdown(combined)
      const groups = output.split(/^## Design Feedback: /m).slice(1)
      ctx.check(
        'Actual notes from two pages are formatted in separate source sections',
        groups.length === 2 &&
          ['A', 'B'].every(
            (letter, i) =>
              groups[i].startsWith(`/${letter.toLowerCase()}\n`) &&
              groups[i].includes(url(letter.toLowerCase())) &&
              groups[i].includes(`**Feedback:** ${body(letter, 0)}`) &&
              groups[i].includes(`**Selected text:** "${label(letter, 0)}"`)
          ),
        { output }
      )
    })
  } finally {
    server.closeAllConnections()
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
  }
}
