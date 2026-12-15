import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { openSettings, requireFixture, until } from './support.mjs'

const grants = (page) =>
  page.evaluate(async () => (await window.api.mobile.listRuntimeAccessGrants()).grants)
async function share(page, empty = false) {
  await openSettings(page, 'servers')
  await page.getByRole('button', { name: empty ? /^(共享|Share)$/ : /^(管理|Manage)$/ }).click()
  const list = page
    .getByRole('heading', { name: /我分享出去的链接|Shared links/i })
    .locator('../..')
  await list.waitFor()
  return list
}
async function links(page, empty = false) {
  const list = await share(page, empty)
  await list.getByRole('button', { name: /^(链接|Links)$/ }).click()
  return list
}
async function copy(page, list) {
  await page.evaluate(() => window.api.ui.writeClipboardText(''))
  try {
    await list.getByRole('button', { name: /^复制 .+ 的链接$|^Copy link for / }).click()
    return await until(() => page.evaluate(() => window.api.ui.readClipboardText()))
  } finally {
    await page.evaluate(() => window.api.ui.writeClipboardText(''))
  }
}
export async function copyLink(ctx) {
  ctx.step('共享此电脑 → 生成访问链接 → 原行复制')
  requireFixture(!(await grants(ctx.page)).length, 'M084 需要空授权列表')
  let id
  try {
    let list = await links(ctx.page, true)
    await ctx.page.locator('input[name="runtime-pairing-intent"][value="local"]').check()
    await ctx.page.getByRole('button', { name: /生成访问链接|Generate Access Link/i }).click()
    const created = await until(async () => (await grants(ctx.page))[0])
    id = created.deviceId
    requireFixture(created.canCopyLink && !created.lastSeenAt, '需要未消费且可复制的测试链接')
    const original = await copy(ctx.page, list)
    const correct = await ctx.page.evaluate(
      async ({ id, original }) =>
        (await window.api.mobile.getRuntimeAccessLinkUrl({ deviceId: id })).pairingUrl === original,
      { id, original }
    )
    ctx.check('复制的是已生成地址', correct, { correct })
    const same = async () => {
      const rows = await grants(ctx.page)
      return (
        rows.length === 1 &&
        rows[0].deviceId === id &&
        rows[0].createdAt === created.createdAt &&
        !rows[0].lastSeenAt
      )
    }
    ctx.check('唯一授权', await same(), { count: (await grants(ctx.page)).length })
    await ctx.shot('首次授权', list)
    ctx.step('同配置重启 → 原行复制 → 比对授权')
    await ctx.restart()
    const persisted = await same()
    ctx.check('重启保留原授权', persisted, { count: (await grants(ctx.page)).length })
    requireFixture(persisted, '原授权无法定位，停止复制')
    list = await links(ctx.page)
    const equal = original === (await copy(ctx.page, list))
    const unchanged = await same()
    ctx.check('地址一致且未增授权', equal && unchanged, { equal, unchanged })
    await ctx.shot('重启后链接列表', list)
    ctx.step('撤销 → 再次重启 → 查链接列表')
    await list.getByRole('button', { name: /^(撤销 |Revoke )/ }).click()
    await until(async () => !(await grants(ctx.page)).length)
    await until(() =>
      ctx.page.evaluate(
        async (deviceId) =>
          (await window.api.mobile.listRuntimeAccessAudit()).entries.some(
            (e) => e.deviceId === deviceId && e.method === 'access.revoke' && e.result === 'allowed'
          ),
        id
      )
    )
    ctx.event('授权撤销审计', { recorded: true })
    await ctx.restart()
    const unavailable = await ctx.page.evaluate(
      async (deviceId) =>
        (await window.api.mobile.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl === null,
      id
    )
    const count = (await grants(ctx.page)).length
    list = await links(ctx.page, count === 0)
    await list
      .getByText(/尚无共享服务器访问权限|No shared server access yet/i)
      .waitFor({ timeout: 3000 })
      .catch(() => {})
    ctx.check(
      '旧链接消失',
      unavailable &&
        count === 0 &&
        (await list.getByText(/尚无共享服务器访问权限|No shared server access yet/i).isVisible()),
      { count, unavailable }
    )
    await ctx.shot('撤销后重启', list)
  } finally {
    await ctx.attempt('回收 M084 测试授权，异常时须在专用环境复核', async () => {
      const remaining = await grants(ctx.page)
      if (id && remaining.some((g) => g.deviceId === id)) {
        await ctx.page.evaluate(
          (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
          id
        )
      }
      requireFixture(!(await grants(ctx.page)).length, '仍有测试授权，立即检查并回收')
      ctx.event('授权回收', { remaining: 0 })
    })
  }
}

async function terminal(page, token) {
  return page.evaluate((key) => {
    const id = window.__store.getState().activeTabId
    const manager = window.__paneManagers?.get(id)
    const pane = manager?.getActivePane?.() ?? manager?.getPanes?.()[0]
    if (!pane) {
      return null
    }
    const t = pane.terminal
    const buffer = t.buffer.active
    let tick = 0
    for (let i = 0; i < t.rows; i++) {
      const line = buffer.getLine(buffer.viewportY + i)?.translateToString(true)
      if (line?.startsWith(`${key} `)) {
        tick = Number(line.split(' ')[1]) || tick
      }
    }
    return {
      id,
      tick,
      focused: document.activeElement === pane.container.querySelector('.xterm-helper-textarea'),
      origin: performance.timeOrigin,
      pty:
        pane.container.closest('[data-pty-id]')?.dataset.ptyId ||
        pane.container.querySelector('[data-pty-id]')?.dataset.ptyId
    }
  }, token)
}

export async function permissions(ctx, c) {
  const { page } = ctx
  requireFixture(
    c.allowGrant === true &&
      c.x.name !== c.y.name &&
      c.x.port !== c.y.port &&
      c.clientHost &&
      c.clientHost !== c.host &&
      c.host,
    '缺少双机、两名独立成员或临时授权许可'
  )
  const clients = [c.x, c.y]
  const list = await share(page)
  const initial = await grants(page)
  const users = clients.map((client) => {
    const rows = initial.filter((g) => g.parentDeviceId && g.name === client.name)
    requireFixture(
      rows.length === 1 && rows[0].connected && rows[0].accessMode === 'team-read',
      '需要在线的只读成员'
    )
    return rows[0]
  })
  requireFixture(
    users[0].parentDeviceId === users[1].parentDeviceId &&
      initial.filter((g) => g.parentDeviceId).length === 2,
    '需要同一专用测试链接的两名成员'
  )
  requireFixture(c.x.token !== c.y.token && c.x.log !== c.y.log, '请分别准备两份独立探针')
  const peers = []
  try {
    for (const client of clients) {
      const remote = await ctx.connect(client)
      const baseline = await terminal(remote.page, client.token)
      requireFixture(
        baseline?.tick && baseline.pty && client.sha === ctx.config.sha,
        '终端探针、PTY 或客户端版本不符'
      )
      requireFixture(
        readFileSync(client.log, 'utf8').split(/\r?\n/)[0] === client.token,
        '宿主探针记录不匹配'
      )
      const watch = await remote.page.evaluateHandle(async () => {
        const api = window.api.runtimeEnvironments
        const snapshots = await api.getStatusSnapshots()
        const ready = snapshots.filter(
          (s) => s.transport === 'ready' && s.verification === 'verified'
        )
        if (ready.length !== 1) {
          return null
        }
        const [target] = ready
        const tracker = {
          changes: 0,
          stop: api.onStatusChanged((s) => {
            if (
              s.environmentId === target.environmentId &&
              (s.transport !== 'ready' || s.retired || s.pairingRevision !== target.pairingRevision)
            ) {
              tracker.changes++
            }
          })
        }
        return tracker
      })
      peers.push({ ...client, page: remote.page, baseline, watch })
      requireFixture(await watch.evaluate((t) => !!t), '需要唯一已验证的在线宿主')
    }
    const id = users[0].deviceId
    const control = list.getByLabel(c.x.name, { exact: true })
    const began = await page.evaluate(() => Date.now())
    const sent = []
    const modes = async () => {
      const rows = await grants(page)
      return users.map(
        (u) => rows.find((g) => g.deviceId === u.deviceId && g.connected)?.accessMode
      )
    }
    async function verifyInputs() {
      for (const { peer, marker, allowed } of sent) {
        const lines = readFileSync(peer.log, 'utf8').split(/\r?\n/)
        requireFixture(
          lines[0] === peer.token && lines.some((l) => l.startsWith('tick ')),
          '日志来源不符'
        )
        const count = lines.filter((l) => l === marker).length
        if (!allowed && count) {
          ctx.check('只读输入被拦截', false, { count })
          requireFixture(false, '只读输入穿透，停止并回收授权')
        }
      }
    }
    try {
      for (const [index, phase] of ['默认只读', '授予完全访问', '恢复只读'].entries()) {
        ctx.step(`${phase} → X、Y 原终端各输入一次`)
        const full = index === 1
        if (index) {
          await control
            .getByText(full ? /^(完全访问|Full access)$/i : /^(只读|Read-only)$/i)
            .click()
        }
        const state = await until(async () => {
          const now = await modes()
          return now[0] === (full ? 'full' : 'team-read') && now
        })
        ctx.check(`${phase} · Y 保持只读`, state[1] === 'team-read', state)
        requireFixture(state[1] === 'team-read', '另一成员状态变化')
        await ctx.shot(phase, list)
        for (const [i, peer] of peers.entries()) {
          const marker = `EVAL${randomBytes(5).toString('hex')}`
          const allowed = full && i === 0
          const start = await terminal(peer.page, peer.token)
          requireFixture(
            start?.tick &&
              start.id === peer.baseline.id &&
              start.pty === peer.baseline.pty &&
              start.origin === peer.baseline.origin,
            '终端重建或切换'
          )
          const surface = peer.page.locator('.xterm:visible')
          await surface.click()
          const focus = await terminal(peer.page, peer.token)
          requireFixture(
            focus?.focused && focus.id === start.id && focus.pty === start.pty,
            '未确认目标终端聚焦，停止输入'
          )
          await peer.page.keyboard.type(marker)
          await peer.page.keyboard.press('Enter')
          sent.push({ peer, marker, allowed })
          const end = await until(async () => {
            const value = await terminal(peer.page, peer.token)
            return value?.tick >= start.tick + 3 && value
          })
          const lines = readFileSync(peer.log, 'utf8').split(/\r?\n/)
          const tick = Number(lines.findLast((l) => l.startsWith('tick '))?.split(' ')[1])
          requireFixture(
            tick >= start.tick && tick <= end.tick + 12,
            '宿主日志与终端实时输出不一致'
          )
          const count = lines.filter((l) => l === marker).length
          ctx.check(
            phase + (i ? ' Y' : ' X'),
            count === Number(allowed) && end.id === start.id && end.pty === start.pty,
            { count, from: start.tick, to: end.tick }
          )
          await verifyInputs()
          await ctx.shot(phase + (i ? ' Y' : ' X'), surface)
        }
      }
      await wait(600)
      await verifyInputs()
      for (const [index, p] of peers.entries()) {
        const changes = await p.watch.evaluate((t) => t.changes)
        ctx.check(`连接连续 ${index ? 'Y' : 'X'}`, changes === 0, { changes })
      }
      const audit = await page.evaluate(
        async ({ deviceId, since }) =>
          (await window.api.mobile.listRuntimeAccessAudit({ since })).entries
            .filter(
              (e) =>
                e.deviceId === deviceId &&
                e.result === 'allowed' &&
                e.at >= since &&
                ['access.grant.full', 'access.restore.readonly'].includes(e.method)
            )
            .sort((a, b) => a.at - b.at)
            .map((e) => e.method),
        { deviceId: id, since: began }
      )
      ctx.check(
        '双向授权审计',
        audit.join(',') === 'access.grant.full,access.restore.readonly',
        audit
      )
    } finally {
      await ctx.attempt('回收 M091 临时权限，异常时立即手动恢复只读', async () => {
        for (const u of users) {
          if ((await grants(page)).find((g) => g.deviceId === u.deviceId)?.accessMode === 'full') {
            await page.evaluate(
              (deviceId) =>
                window.api.mobile.setRuntimeAccessMode({ deviceId, accessMode: 'team-read' }),
              u.deviceId
            )
          }
        }
        requireFixture(
          (await modes()).every((m) => m === 'team-read'),
          '请立即确认两名成员已恢复只读'
        )
      })
    }
  } finally {
    for (const p of peers) {
      await p.watch.evaluate((t) => t?.stop()).catch(() => {})
    }
  }
}
