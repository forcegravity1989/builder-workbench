import { Blocked, until } from './support.mjs'

const expectedChanges = [
  { method: 'access.restore.readonly', mode: 'team-read', action: '恢复只读' },
  { method: 'access.grant.full', mode: 'full', action: '授予完全访问' }
]
const methods = expectedChanges.map(({ method }) => method)
const allowed = /^(已允许|Allowed)$/

export const auditHeading = /^(共享主机访问日志|Shared host access log)$/

export function maskedShot(locator, mask) {
  return {
    screenshot: (options) => locator.screenshot({ ...options, mask, maskColor: '#252525' })
  }
}

export async function verifyPermissionAudit(ctx, dialog, member, since) {
  const { page } = ctx
  const heading = dialog.getByRole('heading', { name: auditHeading })
  await heading.waitFor()
  const locale = (await heading.innerText()).trim() === '共享主机访问日志' ? 'zh' : 'en'
  let entries = []
  // Audit writes complete asynchronously. Preserve the API order and include changes to any device.
  await until(async () => {
    entries = await page.evaluate(
      async ({ since, methods, locale }) => {
        const { entries } = await window.api.mobile.listRuntimeAccessAudit({ since })
        return entries
          .filter((entry) => entry.at >= since && methods.includes(entry.method))
          .map((entry) => ({
            ...entry,
            // The baseline formats in the system locale, newer shells use the UI language.
            times: [undefined, locale].map((language) =>
              new Date(entry.at).toLocaleString(language)
            )
          }))
      },
      { since, methods, locale }
    )
    return entries.length >= expectedChanges.length
  }, 5000).catch((error) => {
    if (!(error instanceof Blocked)) {
      throw error
    }
  })

  const apiMatches =
    entries.length === expectedChanges.length &&
    entries.every(
      (entry, index) =>
        entry.deviceId === member.deviceId &&
        entry.deviceName === member.name &&
        entry.method === expectedChanges[index].method &&
        entry.accessMode === expectedChanges[index].mode &&
        entry.result === 'allowed'
    ) &&
    entries[0].at > entries[1].at
  ctx.check('权限变更审计接口 · 仅 X，恢复记录在上', apiMatches, {
    count: entries.length,
    otherDeviceCount: entries.filter((entry) => entry.deviceId !== member.deviceId).length,
    actions: entries.map((entry) => entry.method)
  })

  const section = heading.locator('../../..')
  await section
    .getByRole('textbox', { name: /^(搜索设备或操作|Search device or action)$/ })
    .fill(member.name)
  const refresh = section.getByRole('button', {
    name: /^(刷新共享主机访问日志|Refresh shared host access log)$/
  })
  await refresh.click()

  const rows = section.locator('.max-h-64 > div')
  let matching = []
  await until(async () => {
    const displayed = await rows.evaluateAll((elements) =>
      elements.map((row) => ({
        action: row.querySelector(':scope > div > div:first-child')?.textContent?.trim(),
        detail: row.querySelector(':scope > div > div:nth-child(2)')?.textContent?.trim(),
        result: row.querySelector(':scope > span')?.textContent?.trim()
      }))
    )
    // Keep the rendered order. Other activity and previous runs can be present in the log.
    matching = displayed.flatMap((row) => {
      const index = entries.findIndex(
        (entry) =>
          entry.times.some((time) => row.detail === `${member.name} · ${time}`) &&
          row.action === expectedChanges.find((change) => change.method === entry.method)?.action
      )
      return index === -1 ? [] : [{ index, ...row }]
    })
    return matching.length >= expectedChanges.length
  }, 5000).catch((error) => {
    if (!(error instanceof Blocked)) {
      throw error
    }
  })
  const uiMatches =
    apiMatches &&
    matching.length === expectedChanges.length &&
    matching.every(
      (row, index) =>
        row.index === index &&
        row.action === expectedChanges[index].action &&
        allowed.test(row.result)
    )
  ctx.check('持有人访问日志与接口一致 · 设备、动作、时间、结果和顺序', uiMatches, {
    matchedRows: matching.length,
    order: matching.map(({ index }) => index + 1),
    allowedRows: matching.filter(({ result }) => allowed.test(result)).length
  })
  if (!uiMatches) {
    return
  }

  await ctx.shot('共享主机访问日志标题', heading)
  for (const [index, { action }] of expectedChanges.entries()) {
    const row = rows
      .filter({ has: page.getByText(action, { exact: true }) })
      .filter({ has: page.getByText(matching[index].detail, { exact: true }) })
    // Only capture each matched row. Its second line contains the device identity and timestamp.
    await ctx.shot(
      `访问日志第 ${index + 1} 条 · ${action}`,
      maskedShot(row, [row.locator(':scope > div > div:nth-child(2)')])
    )
  }
}
