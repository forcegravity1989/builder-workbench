import { execFileSync, execFile } from 'node:child_process'
import { hostname, userInfo, tmpdir } from 'node:os'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { requireFixture } from './support.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const readConfig = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
// Check both output and its stage before mkdir. Reject linked ancestors, even if
// the final report directory does not yet exist.
function verifyOutput(config, sharing) {
  const output = path.resolve(config.output)
  const nested = (parent, child) => {
    const rel = path.relative(parent, child)
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  }
  requireFixture(
    !nested(sharing, output) && !nested(output, sharing),
    '报告目录与专用分享目录不得重叠'
  )
  let current = path.resolve(output, config.stage, 'M086')
  for (;;) {
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (stat) {
      requireFixture(
        stat.isDirectory() &&
          !stat.isSymbolicLink() &&
          path.relative(realpathSync.native(current), current) === '',
        '报告路径不可经过目录链接或别名'
      )
    }
    const parent = path.dirname(current)
    if (parent === current) {
      break
    }
    current = parent
  }
}

// Match the nested auth-status payload accepted by team-membership-client.
function loginUid(payload) {
  if (!payload || typeof payload !== 'object') {
    return null
  }
  for (const [key, value] of Object.entries(payload)) {
    if (
      ['uid', 'userId', 'user_id', 'memberAccount', 'account'].includes(key) &&
      typeof value === 'string' &&
      value.trim()
    ) {
      return value.trim()
    }
    const found = loginUid(value)
    if (found) {
      return found
    }
  }
  return null
}

export function registeredTeam(config) {
  requireFixture(
    process.platform === 'win32' &&
      process.env.MONICA_EVAL_TEAM === 'M086' &&
      config.M086?.readOnly === true &&
      config.isolated === true,
    '仅显式运行已登记的内网专用群只读用例'
  )
  const main = path.dirname(
    execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: import.meta.dirname,
      windowsHide: true,
      encoding: 'utf8'
    }).trim()
  )
  const base = path.join(main, '.bw/runtime/verification')
  requireFixture(
    ['orca-sync-eval.json', 'orca-sync-eval-team.json'].every((file) =>
      lstatSync(path.join(base, file), { throwIfNoEntry: false })?.isFile()
    ),
    '需要预登记的独立评测环境与群白名单'
  )
  const index = readConfig(path.join(base, 'orca-sync-eval.json'))
  const saved = readConfig(index.config)
  const allow = readConfig(path.join(base, 'orca-sync-eval-team.json'))
  const { sharing, machine } = index
  requireFixture(
    machine === hostname() &&
      saved.machine === machine &&
      allow.machine === machine &&
      saved.fixture === config.fixture &&
      allow.fixture === config.fixture &&
      saved.profile === config.profile &&
      allow.profile === config.profile &&
      allow.sharing === sharing &&
      sharing !== index.workflow &&
      realpathSync.native(sharing) === sharing &&
      !lstatSync(sharing).isSymbolicLink() &&
      readConfig(path.join(sharing, 'orca-profile-index.json')).activeProfileId ===
        config.profile &&
      allow.windowsUser === userInfo().username &&
      allow.dedicated === true,
    '本机专用账号、夹具、分享目录或活动配置与登记不一致'
  )
  verifyOutput(config, sharing)
  const groups = [allow.primary, allow.additional, allow.candidate]
  requireFixture(
    groups.every(
      (g) =>
        g &&
        ['groupId', 'spaceId'].every((k) => typeof g[k] === 'string' && /^\d{1,32}$/.test(g[k])) &&
        typeof g.name === 'string' &&
        g.name.trim()
    ) &&
      ['name', 'groupId', 'spaceId'].every(
        (key) => new Set(groups.map((g) => g[key])).size === 3
      ) &&
      typeof allow.candidate.owner === 'string' &&
      allow.candidate.owner.trim() &&
      ['w3Digest', 'loginDigest', 'memberDigest'].every((key) =>
        /^[a-f0-9]{64}$/.test(allow[key])
      ) &&
      path.isAbsolute(allow.binary) &&
      path.basename(allow.binary).toLowerCase() === 'welink-cli.exe' &&
      realpathSync.native(allow.binary) === allow.binary,
    '需要三个不同的白名单群、三项身份指纹及本机 WeLink CLI'
  )
  return allow
}

// Check the browser endpoint against the registered profile BEFORE opening CDP.
export function verifyTeamEndpoint(config, websocket) {
  const allow = registeredTeam(config)
  const portFile = path.join(allow.sharing, 'DevToolsActivePort')
  const record = lstatSync(portFile)
  requireFixture(
    record.isFile() &&
      !record.isSymbolicLink() &&
      record.nlink === 1 &&
      realpathSync.native(portFile) === portFile,
    '专用分享目录端口文件不可信'
  )
  const [port, socket] = readFileSync(portFile, 'utf8').trimEnd().split(/\r?\n/)
  requireFixture(
    port === String(config.port) &&
      /^\/devtools\/browser\/[a-f0-9-]+$/i.test(socket) &&
      websocket === `ws://127.0.0.1:${port}${socket}`,
    '专用分享目录与本轮连接不匹配'
  )
  return allow
}

async function checkMember(allow) {
  const { stdout, stderr } = await promisify(execFile)(allow.binary, ['auth', 'status'], {
    windowsHide: true,
    timeout: 15000,
    encoding: 'utf8'
  }).catch(() => {
    throw new Error('无法核验专用 WeLink 身份')
  })
  let account
  try {
    const payload = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1))
    account = loginUid(payload)
  } catch {
    /* Text-mode auth status is also supported. */
  }
  const id =
    typeof account === 'string'
      ? account.trim()
      : `${stdout}\n${stderr}`.match(
          /(?:UID|User\s*ID|账号|用户\s*ID)\s*[:：]\s*([A-Za-z0-9._-]+)/i
        )?.[1]
  requireFixture(id && digest(id) === allow.loginDigest, 'WeLink 身份与专用测试账号不符')
}

// Called only after the runner has verified its dedicated profile and test account.
// Keep raw CLI responses, internal IDs, URLs and file digests outside report attachments.
async function observeOriginalDirectory({ binary, groupId, spaceId }) {
  requireFixture(
    path.isAbsolute(binary) &&
      path.basename(binary).toLowerCase() === 'welink-cli.exe' &&
      [spaceId, groupId].every((id) => typeof id === 'string' && /^\d{1,32}$/.test(id)),
    '专用 CLI 和群编号需明确指定'
  )
  async function read(command, args) {
    requireFixture(
      ['node-search', 'file-info', 'file-download'].includes(command),
      '仅限只读目录核验'
    )
    const { stdout } = await promisify(execFile)(
      binary,
      ['onebox', command, '--space-id', spaceId, ...args],
      { windowsHide: true, timeout: 30000, encoding: 'utf8' }
    ).catch(() => {
      throw new Error('专用群目录独立读回失败')
    })
    if (command === 'file-download') {
      return
    }
    try {
      return JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1))
    } catch {
      throw new Error('群空间只读命令未返回有效结构')
    }
  }
  const result = await read('node-search', [
    '--name',
    'team.json',
    '--exact-search',
    '--file-type',
    'file',
    '--with-path'
  ])
  const candidates = (result.files ?? result.nodes ?? []).filter(
    (entry) =>
      (entry.name ?? entry.fileName) === 'team.json' &&
      entry.path?.length === 1 &&
      (entry.path[0].name ?? entry.path[0].folderName) === 'BW' &&
      String(entry.path[0].parent ?? entry.path[0].parentId ?? 0) === '0'
  )
  requireFixture(candidates.length === 1, '专用空间未找到唯一的 BW/team.json')
  const [entry] = candidates
  const id = String(entry.id ?? entry.fileId ?? entry.nodeId)
  requireFixture(/^\d+$/.test(id), '文件编号无效')
  const file = ['--file-id', id]
  const info = await read('file-info', file)
  requireFixture(
    String(info.id ?? info.fileId ?? info.nodeId) === id &&
      (info.name ?? info.fileName) === 'team.json' &&
      Number.isSafeInteger(info.versions) &&
      Number.isFinite(info.modifiedAt),
    '群目录缺少可独立比对的版本或修改时间'
  )
  const root = await mkdtemp(path.join(tmpdir(), 'monica-team-check-'))
  try {
    await read('file-download', [...file, '--output', root])
    const bytes = await readFile(path.join(root, 'team.json'))
    let data
    try {
      data = JSON.parse(bytes.toString('utf8'))
    } catch {
      throw new Error('群目录内容无效')
    }
    requireFixture(
      data.team_group_id === groupId && data.team_space_id === spaceId,
      '云端文件和预期群不匹配'
    )
    return JSON.stringify([
      id,
      info.versions,
      info.modifiedAt,
      createHash('sha256').update(bytes).digest('hex')
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
// The caller owns the authenticated, isolated renderer. Never open or sign in another instance.
export async function checkDraftCancellation(ctx) {
  const fixture = verifyTeamEndpoint(ctx.config, ctx.host.websocket)
  requireFixture(
    ctx.host.pid === ctx.config.pid && ctx.host.page === ctx.page,
    '未核准的分享端进程'
  )
  await checkMember(fixture)
  const w3 = await ctx.page.evaluate(async () => {
    const status = await window.api.w3Account.status('settings')
    return status.state === 'signed-in' ? status.identity?.employeeNo : null
  })
  requireFixture(w3 && digest(w3) === fixture.w3Digest, 'W3 身份与专用测试账号不符')
  ctx.event('确认独立分享目录和专用账号', { matched: true })
  ctx.step('从项目墙团队设置打开专用主群，独立读回原始绑定与群目录')
  const { page } = ctx
  const { primary, additional, candidate } = fixture
  const binding = () =>
    page.evaluate(() =>
      ['bw:team-group-id', 'bw:team-space-id', 'bw:team-name', 'bw:team-bindings'].map((key) =>
        localStorage.getItem(key)
      )
    )
  const initial = await binding()
  const other = JSON.parse(initial[3] || '[]')
  requireFixture(
    initial[0] === primary.groupId &&
      initial[1] === primary.spaceId &&
      initial[2] === primary.name &&
      other.length === 1 &&
      other[0].groupId === additional.groupId &&
      other[0].spaceId === additional.spaceId &&
      other[0].name === additional.name,
    '专用配置须仅绑定目标两群'
  )
  requireFixture(
    await page.locator('[data-workbench-team-settings]').isVisible(),
    '请在专用分享实例打开项目墙'
  )
  const before = await observeOriginalDirectory({ ...primary, binary: fixture.binary })
  const dialog = page.locator('[role=dialog][aria-busy]')
  const close = dialog.getByRole('button', { name: '关闭团队设置' })
  const cancel = dialog.getByRole('button', { name: '取消', exact: true })
  requireFixture(!(await page.getByRole('dialog').count()), '先关闭其他弹窗，保留测试项目墙')
  await page.locator('[data-workbench-team-settings]').click()
  await page.getByRole('menuitem', { name: primary.name, exact: true }).click()
  try {
    await dialog.locator('tbody input:not([readonly])').waitFor()
    const endpoint = dialog.locator('tbody input:not([readonly])')
    const draft = `monica-test-draft-${Date.now()}`
    const identity = () => dialog.locator('dl dd').allInnerTexts()
    const same = async () =>
      JSON.stringify(await identity()) === JSON.stringify([primary.groupId, primary.spaceId])
    requireFixture((await same()) && (await endpoint.count()) === 1, '详情与专用群身份不符')
    const memberId = await endpoint.evaluate(
      (el) => el.closest('tr')?.querySelector('td:first-child [title]')?.title
    )
    requireFixture(
      memberId && digest(memberId) === fixture.memberDigest,
      '当前可编辑主机并非专用测试成员'
    )
    ctx.step('编辑本人测试地址，搜索第三个白名单群，仅选中不确认')
    await endpoint.fill(draft)
    requireFixture((await endpoint.inputValue()) === draft, '未写入本机草稿')
    await dialog.getByRole('button', { name: '修改团队' }).click()
    const warning = dialog.getByText('修改团队后将丢弃未保存的内容。')
    await warning.waitFor()
    await ctx.shot('修改前的丢弃提醒', warning)
    await dialog.locator('button[role=combobox]').click()
    await page.getByPlaceholder('搜索群名称').fill(candidate.name)
    await page
      .getByRole('option')
      .filter({ hasText: candidate.name })
      .filter({ hasText: candidate.owner })
      .click()
    await dialog.getByRole('button', { name: '确认修改', disabled: false }).waitFor()
    const picked = await dialog.locator('form p span.font-mono').allInnerTexts()
    requireFixture(
      JSON.stringify(picked) === JSON.stringify([candidate.groupId, candidate.spaceId]),
      '未选中已核准的测试群'
    )
    ctx.step('取消修改，查原稿、本机绑定与原目录版本和内容')
    await cancel.click()
    await endpoint.waitFor()
    const preserved =
      (await same()) &&
      (await endpoint.inputValue()) === draft &&
      JSON.stringify(await binding()) === JSON.stringify(initial)
    await checkMember(fixture)
    const cloud =
      before === (await observeOriginalDirectory({ ...primary, binary: fixture.binary }))
    ctx.check('M086/keep/cancel 取消换群保留原稿与目录', preserved && cloud, { preserved, cloud })
    if (preserved) {
      await ctx.shot('取消后保留测试草稿', endpoint)
    }
  } finally {
    if (await page.getByPlaceholder('搜索群名称').isVisible()) {
      await page.getByPlaceholder('搜索群名称').press('Escape')
    }
    if (await cancel.isVisible()) {
      await cancel.click()
    }
    if (await close.isVisible()) {
      await close.click()
    }
    await dialog.waitFor({ state: 'hidden' })
  }
}
