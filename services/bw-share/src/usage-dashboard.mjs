import { ShareError } from './errors.mjs'
import { tokenMatches } from './tokens.mjs'
import { DAY_MS, isUsageDay, readUsageReport, shanghaiDay } from './usage-report.mjs'

const number = new Intl.NumberFormat('zh-CN')
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const count = (value) => (value == null ? '—' : number.format(value))
const rate = (value) => (value == null ? '—' : percent.format(value))
const isoDay = (time) => new Date(time).toISOString().slice(0, 10)

function card(label, value, change, suffix = '') {
  const delta =
    change == null
      ? '上期对比 —'
      : `较上期 ${change > 0 ? '+' : ''}${number.format(change)}${suffix}`
  return `<article><span>${label}</span><strong>${value}</strong><small>${delta}</small></article>`
}

function trend(report) {
  if (report.daily.length === 0) {
    return '<p>选定日期没有可用的活跃记录。</p>'
  }
  const start = Date.parse(report.start)
  const intervals = Math.max(1, (Date.parse(report.end) - start) / DAY_MS)
  const max = Math.max(1, ...report.daily.map(({ users }) => users))
  const points = report.daily.map(({ day, users }) => ({
    day,
    users,
    x: 44 + ((Date.parse(day) - start) / DAY_MS / intervals) * 700,
    y: 148 - (users / max) * 120
  }))
  const marks = points.map(({ day, users, x, y }, index) => {
    const previous = points[index - 1]
    const line =
      previous && Date.parse(day) - Date.parse(previous.day) === DAY_MS
        ? `<line x1="${previous.x}" y1="${previous.y}" x2="${x}" y2="${y}"/>`
        : ''
    return `${line}<circle cx="${x}" cy="${y}" r="3"><title>${day} · ${users} 人</title></circle>`
  })
  return `<svg viewBox="0 0 780 170" role="img" aria-label="每日活跃用户折线图">
    <path d="M44 28H744M44 148H744" class="gridline"/>
    <text x="4" y="32">${max}</text><text x="4" y="153">0</text>
    ${marks.join('')}
  </svg><div class="chart-dates"><span>${report.start}</span><span>${report.end}</span></div>
  <details><summary>查看每日数值</summary><table><thead><tr><th>日期</th><th>用户</th><th>安装</th></tr></thead>
    <tbody>${report.daily.map(({ day, users, installs }) => `<tr><td>${day}</td><td>${count(users)}</td><td>${count(installs)}</td></tr>`).join('')}</tbody></table></details>`
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function dashboard(report, category) {
  const categories = [...new Set(report.features.map((feature) => feature.category))]
  const rows = report.features
    .filter((feature) => !category || feature.category === category)
    .sort((a, b) => (b.users ?? -1) - (a.users ?? -1) || (b.events ?? -1) - (a.events ?? -1))
    .map(
      ({ name, category, granularity, users, repeatUsers, installs, events }) => `<tr>
      <td>${escapeHtml(name)}<small>${escapeHtml(category)}${granularity === 'unavailable' ? ' · 待接入' : ''}</small></td>
      <td>${count(users)}</td><td>${rate(report.activeUsers > 0 && users != null ? users / report.activeUsers : null)}</td>
      <td>${count(repeatUsers)}</td><td>${count(installs)}</td><td>${count(events)}</td>
    </tr>`
    )
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Monica 运营看板</title>
<style>
  *{box-sizing:border-box} body{margin:0;background:#f3f5f1;color:#18332d;font:15px system-ui,sans-serif}
  main{max-width:1080px;margin:auto;padding:28px 18px} h1{margin:0 0 16px} h2{margin:0 0 12px;font-size:19px}
  form{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin-bottom:18px} label{display:grid;gap:5px}
  input,select,button{font:inherit;padding:7px 10px;border:1px solid #74877c;border-radius:6px;background:white;color:inherit}
  button{background:#19634e;color:white;cursor:pointer} article,section{background:white;border:1px solid #dce5df;border-radius:12px;padding:16px}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
  strong{display:block;font-size:29px;margin:3px 0} small,p{color:#50675e} section{margin-top:14px}
  svg{width:100%;display:block} line{stroke:#19785a;stroke-width:2.5} circle{fill:#19785a} text{font-size:12px}
  .gridline{stroke:#dce5df;fill:none} .chart-dates{display:flex;justify-content:space-between;gap:8px;margin:0 4% 14px}
  table{border-collapse:collapse;width:100%} th,td{padding:9px 6px;border-bottom:1px solid #e5ebe7;text-align:right;font-variant-numeric:tabular-nums}
  th:first-child,td:first-child{text-align:left} td small{display:block} .table-scroll{overflow:auto}
</style>
<main><h1>Monica 运营看板</h1>
<form method="get">
  <label>开始日期<input type="date" name="start" value="${report.start}" required></label>
  <label>结束日期<input type="date" name="end" value="${report.end}" required></label>
  <label>功能分类<select name="category"><option value="">全部功能</option>
  ${categories.map((name) => `<option${name === category ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label>
  <button>更新报告</button>
</form>
<div class="cards">
  ${card('活跃用户', count(report.activeUsers), report.delta.activeUsers)}
  ${card('首次观察到的用户', count(report.firstObservedUsers), report.delta.firstObservedUsers)}
  ${card('上期用户回访率', rate(report.returningShareOfPriorUsers), report.delta.returnPercentagePoints, ' 个百分点')}
  <article><span>活跃安装</span><strong>${count(report.activeInstalls)}</strong><small>有未识别活动的安装 ${count(report.installsWithUnidentifiedActivity)}</small></article>
</div>
<section><h2>每日活跃用户</h2>${trend(report)}</section>
<section><h2>功能使用</h2>
<div class="table-scroll"><table><thead><tr><th>功能动作</th><th>用户</th><th>活跃用户占比</th><th>跨天再用</th><th>安装</th><th>计数</th></tr></thead>
<tbody>${rows.join('') || '<tr><td colspan="6">该分类没有可显示的动作。</td></tr>'}</tbody></table></div>
<p>北京时间。上期为紧邻的等长周期。首次观察以保留的事件为准。折线断点表示当天缺少可用活跃记录。— 表示数据不足或功能待接入。</p>
<p>最早可用日期 ${report.dataAvailableFrom ?? '—'}。对比时段早于该日期时，环比和回访率显示为未知。</p>
</section></main></html>`
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {import('./config.mjs').ShareConfig} config
 * @param {URL} url
 * @param {number} now
 */
export async function serveUsageDashboard(request, response, config, url, now) {
  if (!config.operationsPassword) {
    throw new ShareError(404, 'not_found', 'Unknown route.')
  }
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  response.setHeader('referrer-policy', 'no-referrer')
  const authorization = request.headers.authorization?.match(/^Basic ([A-Za-z0-9+/=]+)$/i)
  const credential = authorization
    ? Buffer.from(authorization[1], 'base64').toString('utf8')
    : undefined
  if (!tokenMatches(credential, `operations:${config.operationsPassword}`)) {
    response.writeHead(401, {
      'www-authenticate': 'Basic realm="Monica Operations", charset="UTF-8"'
    })
    response.end()
    return
  }
  if (request.method !== 'GET') {
    throw new ShareError(405, 'method_not_allowed', 'Use GET.', { allow: 'GET' })
  }
  const today = shanghaiDay.format(new Date(now))
  const end = url.searchParams.get('end') ?? today
  const start = url.searchParams.get('start') ?? isoDay(Date.parse(today) - 6 * DAY_MS)
  if (
    !isUsageDay(start) ||
    !isUsageDay(end) ||
    start > end ||
    end > today ||
    Date.parse(end) - Date.parse(start) >= 90 * DAY_MS
  ) {
    throw new ShareError(400, 'invalid_range', '选择 1 至 90 天，结束日期不得晚于今天。')
  }

  const report = await readUsageReport(config.dataDir, start, end)
  if (url.pathname === '/api/usage-summary') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(report))
    return
  }
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  })
  response.end(dashboard(report, url.searchParams.get('category')))
}
