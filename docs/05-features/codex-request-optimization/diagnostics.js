// Only the three sizes of A18, its coverage and A19's outbound size come from #1001.
const diagnosticsDialog = get('diagnostics')
const sessions = {
  a: {
    title: '设置页修复与多会话请求诊断验证，检查名称和工作区是否便于扫读',
    workspace: 'D:/projects/workbench/settings'
  },
  b: { title: '日志导出', workspace: 'D:/projects/workbench/logs' },
  c: { label: '线程 6c5f83a1' }
}
const samples = [
  {
    session: 'a',
    turn: 17,
    time: '14:31:02',
    method: 'direct',
    raw: 348240,
    zstd: 91740,
    out: 91740,
    items: 344,
    tokens: 20120
  },
  {
    session: 'b',
    turn: 6,
    time: '14:31:12',
    method: 'direct',
    raw: 196440,
    zstd: 48920,
    out: 48920,
    items: 78,
    tokens: 9860
  },
  {
    session: 'c',
    turn: 1,
    time: '14:31:16',
    method: 'direct',
    raw: 18026,
    zstd: 5321,
    out: 5321,
    items: 11,
    tokens: 870
  },
  {
    session: 'a',
    turn: 18,
    time: '14:31:40',
    method: 'new',
    raw: 1085704,
    zstd: 257279,
    out: 54230,
    items: 409,
    covered: 407
  },
  {
    session: 'b',
    turn: 7,
    time: '14:31:48',
    method: 'direct',
    raw: 238410,
    zstd: 59140,
    out: 59140,
    items: 91,
    tokens: 11780
  },
  {
    session: 'a',
    turn: 19,
    time: '14:32:06',
    method: 'reuse',
    raw: 1090248,
    zstd: 258160,
    out: 54462,
    items: 412,
    covered: 407,
    tokens: 13260
  },
  {
    session: 'b',
    turn: 8,
    time: '14:32:11',
    method: 'new',
    raw: 501280,
    zstd: 122376,
    out: 48735,
    items: 135,
    covered: 122,
    tokens: 10800
  },
  {
    session: 'a',
    turn: 20,
    time: '14:32:24',
    method: 'reuse',
    raw: 1106908,
    zstd: 260520,
    out: 55138,
    items: 418,
    covered: 407,
    tokens: 13607
  },
  {
    session: 'b',
    turn: 9,
    time: '14:32:41',
    method: 'reuse',
    raw: 535926,
    zstd: 126540,
    out: 50571,
    items: 143,
    covered: 122,
    tokens: 11157
  }
]
const methods = { new: '新建摘要', reuse: '复用摘要', direct: '直接转发' }
const bytes = new Intl.NumberFormat('en-US')
let count = 0
let capturing = false
let timer
const expandedTurns = new Set()

function renderDiagnostics() {
  const feed = get('diagFeed')
  const focusKey = document.activeElement?.dataset.turn
  const focusedSession = document.activeElement?.dataset.session
  const openSessions = new Set(
    Array.from(
      feed.querySelectorAll('.diag-session[open] > summary'),
      (summary) => summary.dataset.session
    )
  )
  const otherFocused = document.activeElement === get('otherThreadsSummary')
  const otherOpen = get('otherThreads')?.open ?? false
  const query = get('sessionSearch').value.trim().toLocaleLowerCase()
  const visible = samples
    .slice(0, count)
    .reverse()
    .filter(({ session }) => {
      const { title, label, workspace } = sessions[session]
      return (
        !query ||
        [title ?? label, workspace].some((value) => value?.toLocaleLowerCase().includes(query))
      )
    })
  get('captureStatus').textContent = capturing ? '采集中' : count ? '已停止' : '未开启'
  get('captureStatus').dataset.on = String(capturing)
  get('capture').textContent = capturing ? '停止采集' : '开启采集'
  get('diagCount').textContent = '样例数据 · ' + visible.length + ' 条请求'
  const sections = []
  const other = []
  for (const key of new Set(visible.map((record) => record.session))) {
    const { title, label, workspace } = sessions[key]
    const name = title ?? label
    const records = visible.filter((r) => r.session === key)
    const rows = records
      .map((r) => {
        const id = key + r.turn
        const open = expandedTurns.has(id)
        const details =
          '<tr class="diag-detail" id="detail-' +
          id +
          '" ' +
          (open ? '' : 'hidden') +
          '><td colspan="6"><div class="detail-items"><span>' +
          r.time +
          '</span><span>请求项 ' +
          r.items +
          ' · 摘要覆盖 ' +
          (r.covered ?? 0) +
          ' 项</span><span>输入 Token · ' +
          (r.tokens ? bytes.format(r.tokens) + '（本次生成响应 usage）' : '未返回') +
          '</span></div></td></tr>'
        return (
          '<tr><td><button type="button" class="diag-turn" data-turn="' +
          id +
          '" aria-expanded="' +
          open +
          '" aria-controls="detail-' +
          id +
          '"><span aria-hidden="true">' +
          (open ? '▾' : '▸') +
          '</span> 第 ' +
          r.turn +
          ' 轮</button></td><td><span class="method ' +
          r.method +
          '">' +
          methods[r.method] +
          '</span></td><td>' +
          bytes.format(r.raw) +
          '</td><td>' +
          bytes.format(r.zstd) +
          '</td><td>' +
          bytes.format(r.out) +
          '</td><td>200</td></tr>' +
          details
        )
      })
      .join('')
    const workspaceName = workspace?.split(/[\\/]/).filter(Boolean).at(-1) || workspace
    const heading =
      '<summary class="session-heading" data-session="' +
      key +
      '"><span><strong title="' +
      name +
      '">' +
      name +
      '</strong><small>' +
      records[0].time +
      (workspace
        ? '<span class="session-workspace" title="' + workspace + '">' + workspaceName + '</span>'
        : '') +
      '</small></span><small>请求数 ' +
      records.length +
      '</small></summary>'
    const section =
      '<details class="diag-session"' +
      (openSessions.has(key) ? ' open' : '') +
      '>' +
      heading +
      '<div class="diag-table-wrap" tabindex="0" role="region" aria-label="' +
      name +
      '请求"><table class="diag-table" aria-label="' +
      name +
      '请求"><thead><tr><th>轮次</th><th>摘要处理</th><th>原始</th><th>Zstd 后</th><th>实际出站</th><th>HTTP</th></tr></thead><tbody>' +
      rows +
      '</tbody></table></div></details>'
    ;(title ? sections : other).push(section)
  }
  if (other.length)
    sections.push(
      '<details id="otherThreads"' +
        (otherOpen ? ' open' : '') +
        '><summary id="otherThreadsSummary">其他线程（' +
        other.length +
        '）</summary>' +
        other.join('') +
        '</details>'
    )
  const empty =
    count && query
      ? '没有符合搜索条件的线程'
      : capturing
        ? '等待请求'
        : '开启采集后，在这里查看请求'
  feed.innerHTML = sections.join('') || '<p class="diag-empty">' + empty + '</p>'
  if (focusKey) feed.querySelector('[data-turn="' + focusKey + '"]')?.focus({ preventScroll: true })
  if (focusedSession)
    feed.querySelector('[data-session="' + focusedSession + '"]')?.focus({ preventScroll: true })
  if (otherFocused) get('otherThreadsSummary')?.focus({ preventScroll: true })
}
function capture(on) {
  clearInterval(timer)
  capturing = on
  if (on && count < samples.length)
    timer = setInterval(() => {
      count++
      renderDiagnostics()
      if (count === samples.length) clearInterval(timer)
    }, 3200)
  renderDiagnostics()
}
function resetDiagnostics() {
  count = 0
  expandedTurns.clear()
  get('sessionSearch').value = ''
  capture(false)
}
function openDiagnostics(sample = false) {
  if (sample) {
    resetDiagnostics()
    count = 7
    capture(true)
  }
  renderDiagnostics()
  if (!diagnosticsDialog.open) diagnosticsDialog.showModal()
}
get('diagFeed').onclick = (event) => {
  const id = event.target.closest('[data-turn]')?.dataset.turn
  if (!id) return
  if (expandedTurns.has(id)) expandedTurns.delete(id)
  else expandedTurns.add(id)
  renderDiagnostics()
}
get('capture').onclick = () => capture(!capturing)
get('sessionSearch').oninput = renderDiagnostics
get('openDiagnostics').onclick = () => openDiagnostics()
get('closeDiagnostics').onclick = () => diagnosticsDialog.close()
diagnosticsDialog.addEventListener('close', () => get('openDiagnostics').focus())
get('master').addEventListener('click', () => {
  if (get('children').hidden) capture(false)
})
if (location.hash === '#diagnostics') {
  get('scene').value = 'diagnostics'
  openDiagnostics(true)
}
