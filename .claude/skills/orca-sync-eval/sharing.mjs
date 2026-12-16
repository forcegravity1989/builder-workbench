import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { openSettings, requireFixture, until } from './support.mjs'
import { maskedShot, verifyPermissionAudit } from './sharing-audit.mjs'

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
    let probeOnly = true
    for (let i = 0; i < t.rows; i++) {
      const line = buffer.getLine(buffer.viewportY + i)?.translateToString(true)
      if (line?.startsWith(`${key} `)) {
        const sequence = Number(line.slice(key.length + 1))
        if (Number.isSafeInteger(sequence) && sequence > 0) {
          tick = sequence
          continue
        }
      }
      if (line && !/^EVAL[a-f0-9]{10}$/.test(line)) {
        probeOnly = false
      }
    }
    return {
      id,
      tick,
      probeOnly,
      focused: document.activeElement === pane.container.querySelector('.xterm-helper-textarea'),
      origin: performance.timeOrigin,
      pty:
        pane.container.closest('[data-pty-id]')?.dataset.ptyId ||
        pane.container.querySelector('[data-pty-id]')?.dataset.ptyId
    }
  }, token)
}

async function manageSharing(page) {
  await openSettings(page, 'servers')
  await page
    .locator('[data-settings-section="share-computer"]')
    .getByRole('button', { name: /^(管理|Manage)$/ })
    .click()
  const dialog = page.getByRole('dialog', { name: /^(共享此电脑|Share this computer)$/ })
  await dialog.waitFor()
  return dialog
}

async function cleanupPermissions(ctx, link, users, dialog) {
  const { page } = ctx
  const ids = [link.deviceId, ...users.map((user) => user.deviceId)]
  await ctx.attempt('确认 M091 测试成员已恢复只读', async () => {
    const members = async () =>
      (await grants(page)).filter(
        (grant) => grant.parentDeviceId === link.deviceId && ids.includes(grant.deviceId)
      )
    for (const member of await members()) {
      if (member.accessMode === 'full') {
        await page.evaluate(
          (deviceId) =>
            window.api.mobile.setRuntimeAccessMode({ deviceId, accessMode: 'team-read' }),
          member.deviceId
        )
      }
    }
    await until(async () => (await members()).every((grant) => grant.accessMode === 'team-read'))
    ctx.event('测试成员只读状态已复核', { remainingMembers: (await members()).length })
  })

  const revoked = async () => {
    const remaining = await grants(page)
    if (remaining.some((grant) => ids.includes(grant.deviceId))) {
      return false
    }
    return page.evaluate(
      async (deviceId) =>
        (await window.api.mobile.getRuntimeAccessLinkUrl({ deviceId })).pairingUrl === null,
      link.deviceId
    )
  }
  const currentLink = async () => {
    const remaining = await grants(page)
    requireFixture(
      remaining.every(
        (grant) => grant.parentDeviceId !== link.deviceId || ids.includes(grant.deviceId)
      ),
      '测试链接出现未识别成员，须手动核对并回收'
    )
    const target = remaining.find((grant) => grant.deviceId === link.deviceId)
    requireFixture(!target?.parentDeviceId, '测试链接身份变化，须手动核对并回收')
    return target
  }
  let removed = false
  if (dialog) {
    await ctx.attempt('在共享此电脑中撤销 M091 测试链接', async () => {
      const target = await currentLink()
      requireFixture(target, '无法定位测试链接')
      const buttons = dialog
        .getByRole('heading', { name: /^(我分享出去的链接|Shared links)$/ })
        .locator('../..')
      await buttons.getByRole('button', { name: /^(链接|Links)$/ }).click({ timeout: 5000 })
      await buttons
        .getByRole('button', { name: `撤销 ${target.name}`, exact: true })
        .or(buttons.getByRole('button', { name: `Revoke ${target.name}`, exact: true }))
        .click({ timeout: 5000 })
      removed = await until(revoked, 5000)
      ctx.event('测试链接与两名成员已撤销，旧链接不可取回', { via: 'dialog' })
    })
  }
  if (!removed) {
    await ctx.attempt('回收 M091 测试链接及成员，异常时须手动复核', async () => {
      const target = await currentLink()
      if (target) {
        await page.evaluate(
          (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
          link.deviceId
        )
      }
      removed = await until(revoked, 5000)
      ctx.event('测试链接与两名成员已撤销，旧链接不可取回', { via: 'ipc' })
    })
  }
  return removed
}

export async function permissions(ctx, c) {
  const { page } = ctx
  const topology = c.topology
  const loopback = topology === 'loopback'
  const clients = [c.x, c.y]
  requireFixture(
    c.allowGrant === true &&
      c.clientHost &&
      c.host &&
      (loopback ? c.clientHost === c.host : topology === 'physical' && c.clientHost !== c.host),
    '请显式指定 M091.topology 为 loopback 或 physical，核对主机代号与临时授权许可'
  )
  requireFixture(
    clients.every((p) => p?.name && p.token && p.log && p.target && p.sha === ctx.config.sha) &&
      c.x.name !== c.y.name &&
      c.x.pid !== c.y.pid &&
      new Set([ctx.config.port, c.x.port, c.y.port]).size === 3,
    '需要同版本、独立端口的两个成员实例与探针'
  )
  if (loopback) {
    const target = path.resolve(ctx.config.target).toLowerCase()
    requireFixture(
      clients.every(
        (p) => p.pid !== ctx.host.pid && path.resolve(p.target).toLowerCase() === target
      ),
      '同机三实例必须使用同一被测树和各自独立的进程'
    )
  }
  const initial = await grants(page)
  const link = initial.find((grant) => !grant.parentDeviceId)
  const users = clients.map((client) => {
    const rows = initial.filter((g) => g.parentDeviceId && g.name === client.name)
    requireFixture(rows.length === 1, '需要唯一匹配的测试成员')
    return rows[0]
  })
  requireFixture(
    initial.length === 3 &&
      link?.accessMode === 'team-read' &&
      users.every((user) => user.parentDeviceId === link.deviceId) &&
      new Set([link.deviceId, ...users.map((user) => user.deviceId)]).size === 3,
    '专用环境需要唯一的团队只读测试链接和它的两名成员'
  )
  const peers = []
  let dialog
  try {
    requireFixture(
      users.every((user) => user.connected && user.accessMode === 'team-read'),
      '需要两名在线的只读成员'
    )
    requireFixture(c.x.token !== c.y.token && c.x.log !== c.y.log, '请分别准备两份独立探针')
    dialog = await manageSharing(page)
    const list = dialog
      .getByRole('heading', { name: /^(我分享出去的链接|Shared links)$/ })
      .locator('../..')
    for (const [index, client] of clients.entries()) {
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
      const watch = await remote.page.evaluateHandle(
        async ({ loopback, member }) => {
          const api = window.api.runtimeEnvironments
          const snapshots = await api.getStatusSnapshots()
          const ready = snapshots.filter(
            (s) => s.transport === 'ready' && s.verification === 'verified'
          )
          if (ready.length !== 1) {
            return null
          }
          const [target] = ready
          const environment = (await api.list()).find((e) => e.id === target.environmentId)
          const endpoints = environment?.endpoints
          if (
            !member ||
            target.status?.pairedDeviceId !== member ||
            !endpoints?.length ||
            environment.connectionDependency === 'ssh-tunnel' ||
            !endpoints.every(({ endpoint }) => {
              const url = new URL(endpoint)
              const local =
                /^(?:localhost\.?|127(?:\.\d+){3}|\[::1\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]+\])$/.test(
                  url.hostname
                )
              return ['ws:', 'wss:'].includes(url.protocol) && local === loopback
            })
          ) {
            return null
          }
          const tracker = {
            changes: 0,
            stop: api.onStatusChanged((s) => {
              if (
                s.environmentId === target.environmentId &&
                (s.transport !== 'ready' ||
                  s.retired ||
                  s.pairingRevision !== target.pairingRevision)
              ) {
                tracker.changes++
              }
            })
          }
          return tracker
        },
        { loopback, member: users[index].deviceId }
      )
      peers.push({ ...client, page: remote.page, baseline, watch })
      requireFixture(
        await watch.evaluate((t) => !!t),
        loopback
          ? '请核对唯一在线回环宿主及成员身份'
          : '请核对唯一在线物理宿主、非回环地址及成员身份'
      )
    }
    ctx.verifiedTopology = topology
    ctx.event('两名独立成员已核对', { topology })
    const controls = users.map(({ name }) => list.getByLabel(name, { exact: true }))
    const [control] = controls
    const masks = controls.map((locator) =>
      locator.locator('..').locator(':scope > :nth-child(-n+2)')
    )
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
    for (const [index, phase] of ['默认只读', '授予完全访问', '恢复只读'].entries()) {
      ctx.step(`${phase} → X、Y 原终端各输入一次`)
      const full = index === 1
      if (index) {
        await control.getByText(full ? /^(完全访问|Full access)$/i : /^(只读|Read-only)$/i).click()
      }
      const state = await until(async () => {
        const now = await modes()
        return now[0] === (full ? 'full' : 'team-read') && now
      })
      ctx.check(`${phase} · Y 保持只读`, state[1] === 'team-read', state)
      requireFixture(state[1] === 'team-read', '另一成员状态变化')
      await ctx.shot(phase, maskedShot(list, masks))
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
        requireFixture(tick >= start.tick && tick <= end.tick + 12, '宿主日志与终端实时输出不一致')
        const count = lines.filter((l) => l === marker).length
        ctx.check(
          phase + (i ? ' Y' : ' X'),
          count === Number(allowed) && end.id === start.id && end.pty === start.pty,
          { count, from: start.tick, to: end.tick }
        )
        await verifyInputs()
        await ctx.attempt(`${phase} ${i ? 'Y' : 'X'} · 终端截图`, async () => {
          await until(async () => {
            const visible = await terminal(peer.page, peer.token)
            return visible?.probeOnly && visible.id === start.id && visible.pty === start.pty
          }, 15000)
          await ctx.shot(phase + (i ? ' Y' : ' X'), surface)
        })
      }
    }
    await wait(600)
    await verifyInputs()
    for (const [index, p] of peers.entries()) {
      const changes = await p.watch.evaluate((t) => t.changes)
      ctx.check(`连接连续 ${index ? 'Y' : 'X'}`, changes === 0, { changes })
    }
    ctx.step('重新打开共享此电脑，核对持有人访问日志')
    await dialog.getByRole('button', { name: /^(完成|Done)$/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    dialog = undefined
    dialog = await manageSharing(page)
    await verifyPermissionAudit(ctx, dialog, users[0], began)
  } finally {
    const stopping = Promise.allSettled(
      peers.map(async ({ watch }) => {
        try {
          await watch.evaluate((tracker) => tracker?.stop())
        } finally {
          await watch.dispose()
        }
      })
    )
    try {
      if (ctx.verifiedTopology) {
        ctx.permissionsCleared = await cleanupPermissions(ctx, link, users, dialog)
      }
    } finally {
      await Promise.race([stopping, wait(1000, undefined, { ref: false })])
    }
  }
}
