import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DAY_MS, shanghaiDay } from './usage-report.mjs'

const BROAD_FEATURES = 10
const MEDIUM_FEATURES = 4
const HEAVY_ACTIONS = 10
const ERROR_THRESHOLD = 2
const TOP_FEATURES = 3
const TOP_CANDIDATES = 5

// Numeric segments dominate, so 1.4.287 > 1.2.1-local.5. Equal base plus a suffix sorts after the
// bare version (1.2.1-local.5 > 1.2.1): local builds count as newer than their base, deliberately
// not semver prerelease order.
export function compareVersions(a, b) {
  const pa = String(a ?? '')
    .split(/(\d+)/)
    .filter((s) => s !== '')
  const pb = String(b ?? '')
    .split(/(\d+)/)
    .filter((s) => s !== '')
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? ''
    const y = pb[i] ?? ''
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      if (Number(x) !== Number(y)) {
        return Number(x) - Number(y)
      }
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

async function readDirSafe(dir) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  }
}

/**
 * Identity-level pass over raw batches inside [start, end]: per-user last reported version and
 * activity days, plus installs that never carried a username. Rows outside the window are skipped
 * so windowed runs never classify pre-window users as never active. Feature counting stays with
 * readUsageReport so action matching is not duplicated here.
 */
export async function scanUsageIdentities(root, start, end) {
  const users = new Map()
  const installs = new Map()
  const observed = new Set()
  const rootDir = join(root, 'usage-batches')
  for (const dayDir of await readDirSafe(rootDir)) {
    if (!dayDir.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(dayDir.name)) {
      continue
    }
    for (const file of await readDirSafe(join(rootDir, dayDir.name))) {
      if (!file.name.endsWith('.ndjson')) {
        continue
      }
      let text
      try {
        text = await readFile(join(rootDir, dayDir.name, file.name), 'utf8')
      } catch (error) {
        if (error.code === 'ENOENT') {
          continue
        }
        throw error
      }
      for (const line of text.trim().split('\n')) {
        if (!line) {
          continue
        }
        const row = JSON.parse(line)
        const time = Date.parse(row.at)
        const day = shanghaiDay.format(new Date(time))
        const identity = JSON.stringify([row.install, row.id])
        if (day < start || day > end || observed.has(identity)) {
          continue
        }
        observed.add(identity)
        const install = installs.get(row.install) ?? {
          install: row.install,
          firstDay: day,
          lastDay: day,
          lastTime: time,
          lastVersion: row.version,
          users: new Set()
        }
        if (day < install.firstDay) {
          install.firstDay = day
        }
        if (time > install.lastTime) {
          install.lastTime = time
          install.lastDay = day
          install.lastVersion = row.version
        }
        if (row.user) {
          install.users.add(row.user)
          const user = users.get(row.user) ?? {
            user: row.user,
            lastTime: time,
            lastVersion: row.version,
            lastDay: day,
            firstDay: day,
            days: new Set(),
            installs: new Set()
          }
          user.days.add(day)
          user.installs.add(row.install)
          if (day < user.firstDay) {
            user.firstDay = day
          }
          if (time > user.lastTime) {
            user.lastTime = time
            user.lastDay = day
            user.lastVersion = row.version
          }
          users.set(row.user, user)
        }
        installs.set(row.install, install)
      }
    }
  }
  return { users, installs }
}

export function buildUsageAudit(report, scan, { end, activeWithinDays = 14 } = {}) {
  const cutoffDay = shanghaiDay.format(new Date(Date.parse(end) - (activeWithinDays - 1) * DAY_MS))
  const featureMeta = new Map(report.features.map((f) => [f.id, f]))
  const humanIds = new Set(report.humanFeatureIds ?? [])
  const profileByUser = new Map((report.people ?? []).map((p) => [p.user, p]))

  const personRows = []
  for (const profile of report.people ?? []) {
    const days = [...profile.days].sort()
    const lastActiveDay = days.at(-1) ?? null
    const scanUser = scan.users.get(profile.user)
    const featuresUsed = [...profile.features.entries()]
      .filter(([, f]) => f.count > 0)
      .sort((a, b) => b[1].count - a[1].count)
    personRows.push({
      user: profile.user,
      lastVersion:
        scanUser?.lastVersion ?? [...profile.versions].sort(compareVersions).pop() ?? null,
      versions: [...profile.versions].sort(compareVersions),
      installs: profile.installs.size,
      activeDays: days.length,
      firstDay: profile.first ?? days[0] ?? null,
      lastActiveDay,
      recentActive: lastActiveDay !== null && lastActiveDay >= cutoffDay,
      errors: profile.errors,
      actions: profile.actions,
      featureCount: featuresUsed.length,
      topFeatures: featuresUsed.slice(0, TOP_FEATURES).map(([id, f]) => ({
        id,
        name: featureMeta.get(id)?.name ?? id,
        count: f.count
      })),
      categories: [
        ...new Set(featuresUsed.map(([id]) => featureMeta.get(id)?.category).filter(Boolean))
      ],
      features: new Map(featuresUsed)
    })
  }

  let latestVersion = null
  for (const version of [
    ...personRows.map((r) => r.lastVersion),
    ...[...scan.users.values()].map((u) => u.lastVersion)
  ]) {
    if (version && (latestVersion === null || compareVersions(version, latestVersion) > 0)) {
      latestVersion = version
    }
  }

  const adoptionRow = (r) => ({
    user: r.user,
    lastVersion: r.lastVersion,
    versions: r.versions,
    activeDays: r.activeDays,
    lastActiveDay: r.lastActiveDay,
    recentActive: r.recentActive,
    errors: r.errors
  })
  const adoption = {
    latestVersion,
    onLatest: personRows.filter((r) => r.lastVersion === latestVersion).map(adoptionRow),
    onOlder: personRows
      .filter((r) => r.lastVersion !== latestVersion)
      .map(adoptionRow)
      .sort((a, b) => compareVersions(b.lastVersion, a.lastVersion)),
    neverActive: [...scan.users.values()]
      .filter((u) => !profileByUser.has(u.user))
      .map((u) => ({
        user: u.user,
        lastVersion: u.lastVersion,
        firstDay: u.firstDay,
        lastDay: u.lastDay,
        installs: u.installs.size
      }))
      .sort((a, b) => (b.lastDay ?? '').localeCompare(a.lastDay ?? '')),
    unidentifiedInstalls: [...scan.installs.values()]
      .filter((i) => i.users.size === 0)
      .map((i) => ({
        install: i.install,
        lastVersion: i.lastVersion,
        firstDay: i.firstDay,
        lastDay: i.lastDay
      }))
  }

  const churnRow = (r) => ({
    user: r.user,
    lastVersion: r.lastVersion,
    activeDays: r.activeDays,
    lastActiveDay: r.lastActiveDay,
    featureCount: r.featureCount,
    topFeatures: r.topFeatures
  })
  const silent = {
    neverActive: adoption.neverActive,
    zeroFeatureActive: personRows
      .filter((r) => r.featureCount === 0)
      .map((r) => ({
        user: r.user,
        lastVersion: r.lastVersion,
        activeDays: r.activeDays,
        lastActiveDay: r.lastActiveDay,
        errors: r.errors
      })),
    churned: personRows.filter((r) => r.featureCount > 0 && !r.recentActive).map(churnRow)
  }

  const coverageRow = (r) => ({
    user: r.user,
    featureCount: r.featureCount,
    categories: r.categories,
    activeDays: r.activeDays,
    recentActive: r.recentActive,
    errors: r.errors,
    topFeatures: r.topFeatures
  })
  const withFeatures = personRows.filter((r) => r.featureCount > 0)
  const byCoverage = (a, b) => b.featureCount - a.featureCount || b.activeDays - a.activeDays
  const coverage = {
    broad: withFeatures
      .filter((r) => r.featureCount >= BROAD_FEATURES)
      .sort(byCoverage)
      .map(coverageRow),
    medium: withFeatures
      .filter((r) => r.featureCount >= MEDIUM_FEATURES && r.featureCount < BROAD_FEATURES)
      .sort(byCoverage)
      .map(coverageRow),
    focused: withFeatures
      .filter((r) => r.featureCount < MEDIUM_FEATURES)
      .sort(byCoverage)
      .map(coverageRow)
  }

  const heavyUsers = (id) =>
    personRows
      .filter((r) => (r.features.get(id)?.count ?? 0) > 0)
      .sort((a, b) => b.features.get(id).count - a.features.get(id).count)
      .slice(0, TOP_FEATURES)
      .map((r) => ({ user: r.user, count: r.features.get(id).count }))
  const used = []
  const unused = []
  for (const meta of report.features) {
    if (!humanIds.has(meta.id)) {
      continue
    }
    if (meta.users === null || meta.users === 0) {
      unused.push({
        id: meta.id,
        name: meta.name,
        category: meta.category,
        status: meta.users === null ? '无数据' : '有事件但无具名用户'
      })
      continue
    }
    used.push({
      id: meta.id,
      name: meta.name,
      category: meta.category,
      users: meta.users,
      installs: meta.installs,
      events: meta.events,
      topUsers: heavyUsers(meta.id)
    })
  }
  used.sort((a, b) => b.users - a.users || b.events - a.events)

  const interviews = []
  const pushInterview = (entry) => interviews.push(entry)
  for (const r of personRows) {
    const base = {
      user: r.user,
      lastActiveDay: r.lastActiveDay,
      recentActive: r.recentActive,
      activeDays: r.activeDays
    }
    if (r.recentActive && r.errors >= ERROR_THRESHOLD) {
      pushInterview({
        ...base,
        priority: 1,
        theme: '受挫点访谈',
        detail: `近期报错 ${r.errors} 次；主用：${r.topFeatures.map((f) => f.name).join('、') || '无功能动作'}`
      })
    } else if (r.featureCount > 0 && !r.recentActive) {
      pushInterview({
        ...base,
        priority: 2,
        theme: '流失回访',
        detail: `最后活跃 ${r.lastActiveDay}；曾用 ${r.featureCount} 个功能：${r.topFeatures.map((f) => f.name).join('、')}`
      })
    } else if (r.featureCount === 0) {
      pushInterview({
        ...base,
        priority: 3,
        theme: '上手障碍访谈',
        detail: `有 ${r.activeDays} 个活跃日但无功能动作${r.errors ? `；报错 ${r.errors} 次` : ''}`
      })
    } else if (r.featureCount >= BROAD_FEATURES) {
      pushInterview({
        ...base,
        priority: 5,
        theme: '整体体验访谈',
        detail: `覆盖 ${r.featureCount} 个功能、${r.categories.length} 个分类`
      })
    } else if (r.featureCount < MEDIUM_FEATURES && r.actions >= HEAVY_ACTIONS) {
      pushInterview({
        ...base,
        priority: 4,
        theme: '功能深访',
        detail: `集中于：${r.topFeatures.map((f) => `${f.name}(${f.count})`).join('、')}`
      })
    } else {
      pushInterview({
        ...base,
        priority: 6,
        theme: '功能使用访谈',
        detail: `覆盖 ${r.featureCount} 个功能：${r.topFeatures.map((f) => f.name).join('、')}`
      })
    }
  }
  for (const n of adoption.neverActive) {
    pushInterview({
      user: n.user,
      lastActiveDay: n.lastDay,
      recentActive: (n.lastDay ?? '') >= cutoffDay,
      activeDays: 0,
      priority: 3,
      theme: '上手障碍访谈',
      detail: `启动过但从未有活跃动作；最后出现 ${n.lastDay}，版本 ${n.lastVersion}`
    })
  }
  interviews.sort(
    (a, b) =>
      a.priority - b.priority ||
      (b.lastActiveDay ?? '').localeCompare(a.lastActiveDay ?? '') ||
      b.activeDays - a.activeDays
  )

  const recommendations = []
  for (const meta of [...report.features].sort(
    (a, b) => (a.category ?? '').localeCompare(b.category ?? '') || (b.users ?? 0) - (a.users ?? 0)
  )) {
    if (!humanIds.has(meta.id) || (meta.users ?? 0) < 1) {
      continue
    }
    const candidates = personRows
      .filter((r) => r.recentActive && (r.features.get(meta.id)?.count ?? 0) === 0)
      .sort((a, b) => b.activeDays - a.activeDays)
      .slice(0, TOP_CANDIDATES)
      .map((r) => ({ user: r.user, activeDays: r.activeDays, featureCount: r.featureCount }))
    if (candidates.length) {
      recommendations.push({
        id: meta.id,
        name: meta.name,
        category: meta.category,
        users: meta.users,
        candidates
      })
    }
  }

  return {
    window: {
      start: report.start,
      end: report.end,
      timezone: report.timezone,
      dataAvailableFrom: report.dataAvailableFrom,
      cutoffDay,
      activeWithinDays
    },
    totals: {
      users: report.activeUsers,
      installs: report.activeInstalls,
      unidentifiedInstalls: report.installsWithUnidentifiedActivity,
      events: report.receivedEvents
    },
    adoption,
    silent,
    coverage,
    features: { used, unused },
    interviews,
    recommendations
  }
}

const cell = (v) => String(v ?? '—').replaceAll('|', '\\|')
const day = (v) => v ?? '—'
const featuresText = (list) => list.map((f) => `${f.name}(${f.count})`).join('、') || '—'

export function renderUsageAuditMarkdown(audit) {
  const {
    window: w,
    totals,
    adoption,
    silent,
    coverage,
    features,
    interviews,
    recommendations
  } = audit
  const lines = []
  lines.push(
    `# Monica 使用遥测 · 运营分析名单`,
    ``,
    `- 窗口：${w.start} ~ ${w.end}（${w.timezone}），数据最早来自 ${day(w.dataAvailableFrom)}`,
    `- 活跃口径：近 ${w.activeWithinDays} 天（自 ${w.cutoffDay}）有活跃日`,
    `- 总览：识别用户 ${cell(totals.users)}，安装 ${cell(totals.installs)}，窗口内有活跃动作的匿名安装 ${cell(totals.unidentifiedInstalls)}，窗口内事件 ${cell(totals.events)}`,
    `- 最新版本：${cell(adoption.latestVersion)}`,
    ``
  )

  lines.push(`## 1. 版本采纳`, ``)
  const adoptionTable = (rows) => {
    lines.push(
      `| 用户 | 最近上报版本 | 历史版本 | 活跃日 | 最后活跃 | 近${w.activeWithinDays}天 | 报错 |`,
      `| --- | --- | --- | --- | --- | --- | --- |`
    )
    for (const r of rows) {
      lines.push(
        `| ${cell(r.user)} | ${cell(r.lastVersion)} | ${cell(r.versions.join(', '))} | ${r.activeDays} | ${day(r.lastActiveDay)} | ${r.recentActive ? '是' : '否'} | ${r.errors} |`
      )
    }
    lines.push(``)
  }
  lines.push(`### 已在最新版本（${adoption.onLatest.length} 人）`, ``)
  adoptionTable(adoption.onLatest)
  lines.push(`### 停在旧版本（${adoption.onOlder.length} 人）`, ``)
  adoptionTable(adoption.onOlder)
  lines.push(`### 窗口内从未关联用户名的安装（${adoption.unidentifiedInstalls.length} 个）`, ``)
  if (adoption.unidentifiedInstalls.length) {
    lines.push(`| 安装 ID | 最近版本 | 首次出现 | 最后出现 |`, `| --- | --- | --- | --- |`)
    for (const i of adoption.unidentifiedInstalls) {
      lines.push(
        `| ${cell(i.install)} | ${cell(i.lastVersion)} | ${day(i.firstDay)} | ${day(i.lastDay)} |`
      )
    }
    lines.push(``)
  }

  lines.push(`## 2. 装了没用`, ``)
  lines.push(`### 启动过但从未有活跃动作（${silent.neverActive.length} 人）`, ``)
  if (silent.neverActive.length) {
    lines.push(
      `| 用户 | 最近版本 | 首次出现 | 最后出现 | 安装数 |`,
      `| --- | --- | --- | --- | --- |`
    )
    for (const n of silent.neverActive) {
      lines.push(
        `| ${cell(n.user)} | ${cell(n.lastVersion)} | ${day(n.firstDay)} | ${day(n.lastDay)} | ${n.installs} |`
      )
    }
    lines.push(``)
  }
  lines.push(`### 有活跃日但零功能动作（${silent.zeroFeatureActive.length} 人）`, ``)
  if (silent.zeroFeatureActive.length) {
    lines.push(`| 用户 | 最近版本 | 活跃日 | 最后活跃 | 报错 |`, `| --- | --- | --- | --- | --- |`)
    for (const z of silent.zeroFeatureActive) {
      lines.push(
        `| ${cell(z.user)} | ${cell(z.lastVersion)} | ${z.activeDays} | ${day(z.lastActiveDay)} | ${z.errors} |`
      )
    }
    lines.push(``)
  }
  lines.push(
    `### 曾活跃、近 ${w.activeWithinDays} 天无活跃（流失，${silent.churned.length} 人）`,
    ``
  )
  if (silent.churned.length) {
    lines.push(
      `| 用户 | 最近版本 | 活跃日 | 最后活跃 | 用过功能数 | 曾用主要功能 |`,
      `| --- | --- | --- | --- | --- | --- |`
    )
    for (const c of silent.churned) {
      lines.push(
        `| ${cell(c.user)} | ${cell(c.lastVersion)} | ${c.activeDays} | ${day(c.lastActiveDay)} | ${c.featureCount} | ${featuresText(c.topFeatures)} |`
      )
    }
    lines.push(``)
  }

  lines.push(`## 3. 功能覆盖面分层`, ``)
  const coverageTable = (rows) => {
    lines.push(
      `| 用户 | 功能数 | 分类 | 活跃日 | 近${w.activeWithinDays}天 | 报错 | Top 功能(次数) |`,
      `| --- | --- | --- | --- | --- | --- | --- |`
    )
    for (const r of rows) {
      lines.push(
        `| ${cell(r.user)} | ${r.featureCount} | ${cell(r.categories.join('、'))} | ${r.activeDays} | ${r.recentActive ? '是' : '否'} | ${r.errors} | ${featuresText(r.topFeatures)} |`
      )
    }
    lines.push(``)
  }
  lines.push(`### 广泛（≥${BROAD_FEATURES} 个功能，${coverage.broad.length} 人）`, ``)
  coverageTable(coverage.broad)
  lines.push(
    `### 中等（${MEDIUM_FEATURES}–${BROAD_FEATURES - 1} 个功能，${coverage.medium.length} 人）`,
    ``
  )
  coverageTable(coverage.medium)
  lines.push(`### 专注（1–${MEDIUM_FEATURES - 1} 个功能，${coverage.focused.length} 人）`, ``)
  coverageTable(coverage.focused)

  lines.push(`## 4. 功能 × 用户`, ``)
  lines.push(`### 无人使用的功能（${features.unused.length} 个）`, ``)
  if (features.unused.length) {
    lines.push(`| 功能 | 分类 | 状态 |`, `| --- | --- | --- |`)
    for (const f of features.unused) {
      lines.push(`| ${cell(f.name)} | ${cell(f.category)} | ${cell(f.status)} |`)
    }
    lines.push(``)
  }
  lines.push(`### 有人使用的功能（按使用人数排序，${features.used.length} 个）`, ``)
  lines.push(
    `| 功能 | 分类 | 人数 | 安装 | 事件 | 重度用户(次数) |`,
    `| --- | --- | --- | --- | --- | --- |`
  )
  for (const f of features.used) {
    lines.push(
      `| ${cell(f.name)} | ${cell(f.category)} | ${f.users} | ${cell(f.installs)} | ${cell(f.events)} | ${f.topUsers.map((u) => `${cell(u.user)}(${u.count})`).join('、')} |`
    )
  }
  lines.push(``)

  lines.push(`## 5. 访谈优先级名单`, ``)
  lines.push(
    `| # | 用户 | 建议主题 | 依据 | 最后活跃 | 近${w.activeWithinDays}天 |`,
    `| --- | --- | --- | --- | --- | --- |`
  )
  interviews.forEach((it, index) => {
    lines.push(
      `| ${index + 1} | ${cell(it.user)} | ${cell(it.theme)} | ${cell(it.detail)} | ${day(it.lastActiveDay)} | ${it.recentActive ? '是' : '否'} |`
    )
  })
  lines.push(``)

  lines.push(`## 6. 推荐候选（人工触达，每功能最多 ${TOP_CANDIDATES} 人）`, ``)
  if (!recommendations.length) {
    lines.push(`（无：没有既有人用、又有近期活跃未使用者的功能）`, ``)
  }
  for (const r of recommendations) {
    lines.push(
      `- **${cell(r.name)}**（${cell(r.category)}，已有 ${r.users} 人用）：${r.candidates
        .map((c) => `${cell(c.user)}(活跃${c.activeDays}日/覆盖${c.featureCount}功能)`)
        .join('、')}`
    )
  }
  lines.push(``)
  return lines.join('\n')
}
