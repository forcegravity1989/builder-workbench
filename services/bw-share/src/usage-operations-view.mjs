import { readFile } from 'node:fs/promises'
import { DAY_MS } from './usage-report.mjs'

const css = await readFile(new URL('./usage-operations.css', import.meta.url), 'utf8')
const number = new Intl.NumberFormat('zh-CN')
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const time = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'short'
})
const count = (value) => (value == null ? '—' : number.format(value))
const share = (value, total) => (total > 0 && value != null ? percent.format(value / total) : '—')
const displayTime = (value) => time.format(new Date(value))

const groups = {
  开发工作区: ['项目与工作树', '终端与浏览器'],
  会话与自动化: ['会话与 Agent', 'Bot 与自动化'],
  分享与协作: ['工件分享与反馈', '共享主机与协作'],
  项目与交付: ['项目与版本计划', '任务与评审', '验收与部署']
}

const filters = [
  ['version', '使用版本', []],
  ['feature', '使用功能', []],
  [
    'activity',
    '活跃类型',
    [
      ['new', '首次使用'],
      ['repeat', '跨天使用']
    ]
  ],
  [
    'depth',
    '功能覆盖',
    [
      ['3', '至少 3 项'],
      ['8', '至少 8 项']
    ]
  ],
  [
    'errors',
    '异常记录',
    [
      ['yes', '有记录'],
      ['no', '无记录']
    ]
  ],
  [
    'sort',
    '排序',
    [
      ['recent', '最近活跃'],
      ['days', '活跃天数'],
      ['features', '功能数']
    ]
  ]
]

function html(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function link(params, changes = {}, anchor = '', basePath = '') {
  const query = new URLSearchParams(params)
  for (const [name, value] of Object.entries(changes)) {
    if (value == null || value === '') {
      query.delete(name)
    } else {
      query.set(name, value)
    }
  }
  return html(`${basePath}/operations?${query}${anchor}`)
}

function rangeFields(report, type = 'date') {
  return ['start', 'end']
    .map((key, index) => {
      const input = `<input type="${type}" name="${key}" value="${report[key]}" required>`
      return type === 'hidden' ? input : `<label>${index ? '结束日期' : '开始日期'}${input}</label>`
    })
    .join('')
}

function tile(label, value, note = '') {
  return `<article><span>${label}</span><strong>${count(value)}</strong><small>${note}</small></article>`
}

function compare(delta, unit = '人') {
  return delta == null ? '上期对比 —' : `较上期 ${delta > 0 ? '+' : ''}${count(delta)} ${unit}`
}

function trend(report) {
  if (!report.daily.length) {
    return '<p>选定日期没有可用的活跃记录。</p>'
  }
  const start = Date.parse(report.start)
  const intervals = Math.max(1, (Date.parse(report.end) - start) / DAY_MS)
  const max = Math.max(1, ...report.daily.map(({ users }) => users))
  const points = report.daily.map(({ day, users }) => {
    const first = report.dailyFirst.get(day) ?? 0
    return {
      day,
      first,
      returning: users - first,
      x: 34 + ((Date.parse(day) - start) / DAY_MS / intervals) * 542
    }
  })
  const y = (value) => 129 - (value * 104) / max
  const series = ['first', 'returning'].map(
    (key) =>
      `<g class="${key}">${points
        .map((point, index) => {
          const prev = points[index - 1]
          const line =
            prev && Date.parse(point.day) - Date.parse(prev.day) === DAY_MS
              ? `<line x1="${prev.x}" y1="${y(prev[key])}" x2="${point.x}" y2="${y(point[key])}"/>`
              : ''
          return `${line}<circle cx="${point.x}" cy="${y(point[key])}" r="3.5"><title>${point.day} · ${key === 'first' ? '首次观察' : '回访'} ${point[key]} 人</title></circle>`
        })
        .join('')}</g>`
  )
  return `<svg viewBox="0 0 610 145" role="img" aria-label="每日首次观察与回访用户折线图">
    <path d="M34 25H576M34 129H576" class="gridline"/><text x="5" y="29">${max}</text>
    <text x="5" y="133">0</text>${series.join('')}</svg>
    <div class="dates"><span>${report.start}</span><span>${report.end}</span></div>
    <details><summary>查看每日数值</summary><div class="scroll"><table>
    <thead><tr><th>日期</th><th>首次观察</th><th>回访</th><th>安装</th></tr></thead>
    <tbody>${report.daily
      .map(({ day, users, installs }) => {
        const first = report.dailyFirst.get(day) ?? 0
        return `<tr><td>${day}</td><td>${first}</td><td>${users - first}</td><td>${installs}</td></tr>`
      })
      .join('')}</tbody></table></div></details>`
}

function pageControls(params, current, pages, parameter, anchor, basePath = '') {
  if (pages <= 1) {
    return ''
  }
  const jump = (n, label) =>
    `<a class="button" href="${link(params, { [parameter]: n }, anchor, basePath)}">${label}</a>`
  return `<div class="pagination">${current > 1 ? jump(current - 1, '上一页') : ''}
    <span>${current} / ${pages}</span>${current < pages ? jump(current + 1, '下一页') : ''}</div>`
}

function pageNumber(value, pages) {
  return Math.min(pages || 1, Math.max(1, Number.parseInt(value, 10) || 1))
}

function profileList(report, params, features, q, basePath = '') {
  const version = params.get('version')
  const feature = params.get('feature')
  const activity = params.get('activity')
  const errors = params.get('errors')
  const depth = params.get('depth')
  const sort = params.get('sort')
  const versions = [...new Set(report.people.flatMap((profile) => [...profile.versions]))].sort()
  const people = report.people
    .filter((profile) => {
      const used = profile.features.get(feature)
      return (
        (!q || profile.user.toLowerCase().includes(q.toLowerCase())) &&
        (!version || profile.versions.has(version)) &&
        (!feature || (used && (!version || used.versions.has(version)))) &&
        (activity !== 'new' || profile.first >= report.start) &&
        (activity !== 'repeat' || profile.days.size > 1) &&
        (!['3', '8'].includes(depth) || profile.features.size >= Number(depth)) &&
        (errors !== 'yes' || profile.errors > 0) &&
        (errors !== 'no' || profile.errors === 0)
      )
    })
    .sort((a, b) => {
      const priority =
        sort === 'days'
          ? b.days.size - a.days.size
          : sort === 'features'
            ? b.features.size - a.features.size
            : 0
      return priority || b.last - a.last || a.user.localeCompare(b.user)
    })
  const labels = new Map(features.map(({ id, name }) => [id, name]))
  const pages = Math.ceil(people.length / 10)
  const page = pageNumber(params.get('page'), pages)
  const cards = people.slice((page - 1) * 10, page * 10).map((profile) => {
    const favorite = [...profile.features].sort(([, a], [, b]) => b.count - a.count)[0]?.[0]
    return `<a class="person" href="${link(params, { person: profile.key }, '', basePath)}">
      <div class="identity"><span class="avatar" aria-hidden="true">${html([...profile.user][0])}</span><b>${html(profile.user)}</b>${profile.inferred ? '<small>含推断</small>' : ''}</div>
      <div class="stats">${[
        ['活跃天', profile.days.size],
        ['功能', profile.features.size],
        ['动作', profile.actions]
      ]
        .map(([label, value]) => `<div><b>${count(value)}</b><small>${label}</small></div>`)
        .join('')}</div>
      <small class="favorite">${favorite ? `常用 · ${html(labels.get(favorite))}` : '有活跃记录'}</small>
      <div class="foot"><small>${displayTime(profile.last).slice(5)}</small>
      ${profile.errors ? `<small class="warn">异常 ${count(profile.errors)}</small>` : ''}</div>
    </a>`
  })
  const controls = filters.map(([key, label, values]) => {
    const items =
      key === 'version'
        ? versions.map((v) => [v, v])
        : key === 'feature'
          ? features.filter((f) => f.users > 0).map((f) => [f.id, f.name])
          : values
    return `<select name="${key}" aria-label="${label}"><option value="">${key === 'sort' ? '最近活跃优先' : `${label} · 全部`}</option>
      ${items
        .filter(([id]) => id !== 'recent')
        .map(
          ([value, name]) =>
            `<option value="${html(value)}"${params.get(key) === value ? ' selected' : ''}>${html(name)}</option>`
        )
        .join('')}</select>`
  })
  const reset = link({ start: report.start, end: report.end }, {}, '#profiles', basePath)
  return `<section id="profiles"><div class="row"><h2>用户画像</h2><small>${count(people.length)} / ${count(report.activeUsers)} 位活跃用户</small></div>
    <form class="filters" method="post" action="${basePath}/operations#profiles">${rangeFields(report, 'hidden')}
    <input type="search" name="q" aria-label="搜索 W3 用户名" placeholder="搜索 W3 用户名" maxlength="256" value="${html(q)}">
    ${controls.join('')}<button>筛选</button><a href="${reset}">重置</a></form>
    <div class="people">${cards.join('')}</div>${cards.length ? '' : '<p>没有符合条件的用户。</p>'}
    ${pageControls(params, page, pages, 'page', '#profiles', basePath)}</section>`
}

function featureRanks(report, features, basePath = '') {
  return Object.entries(groups)
    .map(([group, categories], index) => {
      const rows = features
        .filter((feature) => categories.includes(feature.category))
        .sort((a, b) => (b.users ?? -1) - (a.users ?? -1))
      const ids = new Set(rows.map(({ id }) => id))
      const users = report.people.filter((profile) =>
        [...profile.features.keys()].some((id) => ids.has(id))
      ).length
      return `<details${index === 0 ? ' open' : ''}><summary><b>${html(group)}</b>　<small>${report.activeUsers == null ? '—' : count(users)} 人</small></summary>
    ${rows
      .map(
        ({ id, name, users }) => `<div class="rank"><span>${html(name)}</span>
      <progress aria-label="${html(name)}使用人数占比" value="${users ?? 0}" max="${Math.max(1, report.activeUsers ?? 0)}"></progress>
      ${users > 0 ? `<a href="${link({ start: report.start, end: report.end, feature: id }, {}, '#profiles', basePath)}">${count(users)} 人</a>` : count(users)}
    </div>`
      )
      .join('')}</details>`
    })
    .join('')
}

export function operationsOverview(report, params, query, basePath = '') {
  const features = report.features.filter(({ id }) => report.humanFeatureIds.includes(id))
  const breadth = report.people.filter(({ features }) => features.size >= 3).length
  const repeat = report.activeUsers == null ? null : report.repeatUsers
  const activeFeatures = features.filter(({ events }) => events > 0).length
  return shell(`<div class="row heading"><div><h1>用户与功能使用</h1><small>${report.start} — ${report.end} · 北京时间</small></div>
    <form method="get" action="${basePath}/operations">${rangeFields(report)}<button>更新报告</button></form></div>
    <div class="kpis">${tile('活跃用户', report.activeUsers, compare(report.delta.activeUsers))}
    ${tile('首次观察到的用户', report.firstObservedUsers, compare(report.delta.firstObservedUsers))}
    ${tile('跨天使用用户', repeat, compare(report.priorRepeatUsers == null ? null : repeat - report.priorRepeatUsers))}
    ${tile('被使用的功能', report.activeUsers == null ? null : activeFeatures, compare(report.priorFeatures == null ? null : activeFeatures - report.priorFeatures, '项'))}</div>
    <section><div class="row"><h2>活跃用户趋势</h2><small><span class="first">● 首次观察</span>　<span class="returning">● 回访</span></small></div>
    <div class="analysis"><div>${trend(report)}</div><aside>
      <div><small>跨天使用占比</small><strong>${share(repeat, report.activeUsers)}</strong><small>${count(repeat)} / ${count(report.activeUsers)} 位活跃用户</small></div>
      <div><small>使用至少 3 项功能</small><strong>${share(breadth, report.activeUsers)}</strong><small>${count(report.activeUsers == null ? null : breadth)} / ${count(report.activeUsers)} 位活跃用户</small></div>
      <div><small>活跃安装</small><strong>${count(report.activeInstalls)}</strong><small>含未识别活动 ${count(report.installsWithUnidentifiedActivity)} 个安装</small></div></aside></div>
    <p class="note">${report.hasInferredActivity ? '部分记录按安装名单推断归属，可能影响人数和历史对比。' : ''}首次观察以保留记录为准。折线断点表示当天无可用活动记录。最早可用日期 ${report.dataAvailableFrom ?? '—'}。推广版默认开启遥测，采集覆盖可能随升级变化。切换日期待确认。</p></section>
    ${profileList(report, params, features, query, basePath)}
    <section><div class="row"><h2>功能使用人数</h2><small>${report.hasInferredActivity ? '按用户名去重，含推断' : '各类按 W3 用户去重'}</small></div>
    <div class="ranks">${featureRanks(report, features, basePath)}</div></section>`)
}

export function operationsPerson(report, params, profile, basePath = '') {
  const back = link(params, { person: null, log: null, logPage: null }, '#profiles', basePath)
  if (!profile) {
    return shell(`<a href="${back}">← 返回用户画像</a><h1>当前期间没有该用户的活跃记录</h1>`)
  }
  const names = new Map(report.features.map(({ id, name }) => [id, name]))
  const onlyErrors = params.get('log') === 'errors'
  const logs = profile.timeline
    .filter(({ error }) => !onlyErrors || error)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const pages = Math.ceil(logs.length / 50)
  const page = pageNumber(params.get('logPage'), pages)
  return shell(`<a href="${back}">← 返回用户画像</a><h1>${html(profile.user)}${profile.inferred ? ' · 含推断' : ''}</h1>
    <small>${report.start} — ${report.end} · 北京时间 · 使用版本 ${html([...profile.versions].sort().join('、'))}</small>
    <div class="kpis">${tile('活跃天数', profile.days.size)}${tile('使用功能', profile.features.size)}
      ${tile('功能动作记录', profile.actions, '含按日采集的使用记录')}${tile('Agent 异常记录', profile.errors)}</div>
    <div class="detail"><section><h2>功能使用分布</h2><p class="note">${count(profile.installs.size)} 个活跃安装。派生项可与基础动作重叠。</p>
      ${
        [...profile.features]
          .sort(([, a], [, b]) => b.count - a.count)
          .map(
            ([id, value]) =>
              `<div class="log"><span>${html(names.get(id))}</span><b>${count(value.count)} 条</b></div>`
          )
          .join('') || '<p>本期只有活跃记录。</p>'
      }</section>
    <section><div class="row"><h2>操作时间线</h2><a href="${link(params, { log: onlyErrors ? null : 'errors', logPage: null }, '', basePath)}">
      ${onlyErrors ? '查看全部记录' : '只看异常'}</a></div>
      ${
        logs
          .slice((page - 1) * 50, page * 50)
          .map(
            ({ at, version, feature, error, agent, inferred }) =>
              `<div class="log"><time>${displayTime(at)}</time><b class="${error ? 'warn' : ''}">${
                error ? `Agent 异常${agent ? ` · ${html(agent)}` : ''}` : html(feature)
              }${inferred ? ' · 推断' : ''}</b><small>${html(version)}</small></div>`
          )
          .join('') || '<p>没有符合条件的记录。</p>'
      }
      ${pageControls(params, page, pages, 'logPage', '', basePath)}</section></div>`)
}

function shell(content) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Monica 运营看板</title><style>${css}</style>
    <header><b>Monica</b><span>产品运营</span></header><main>${content}</main></html>`
}
