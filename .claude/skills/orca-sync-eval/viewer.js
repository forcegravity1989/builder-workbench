;(function () {
  const data = JSON.parse(document.getElementById('eval-data').textContent)
  const stages = { base: '同步前', first: '同步后首次', repair: '修复复测' }
  const stageEntries = Object.entries(stages)
  const restartModes = { native: '产品原生重启', supervised: '外部启动器重启' }
  const make = (tag, parent, content) => {
    const node = document.createElement(tag)
    if (content !== undefined) {
      node.textContent = content
    }
    parent.append(node)
    return node
  }
  const bar = document.createElement('section')
  document.querySelector('main').prepend(bar)
  bar.style.cssText = 'padding:14px 0;line-height:1.8'
  make('strong', bar, '自研功能保留率 · 试点脚本读数（非全量，需结合检视）')
  if (data.reviews.priorityOutsidePilot === null) {
    make('div', bar, '演练 · 未提供同步清单，保留率未知')
  }
  for (const stage of ['first', 'repair']) {
    const metric = data[stage]
    make(
      'div',
      bar,
      `${stages[stage]} · ${metric.rate === null ? '未知' : `${metric.rate}%`}　脚本保留 ${
        metric.kept.length
      } / 同步前可用 ${metric.base.length}　含新增失败子项 ${
        metric.regressed.join('、') || '无已确认项'
      }　待验证 ${metric.unknown.length}　基线未知 ${metric.baselineUnknown.length}　不可比 ${metric.incomparable.join('、') || '—'}　试点待检视 ${metric.pending.length}　需复核 ${metric.concerns.join('、') || '—'}`
    )
  }
  const rateText = (metric) => (metric.rate === null ? '未知' : `${metric.rate}%`)
  make(
    'div',
    bar,
    `单机 ${data.desktop.length} 项 · 首轮 ${rateText(data.desktopOnly.first)} · 复测 ${rateText(data.desktopOnly.repair)}　双机 M091 单列在下方，仍计入试点总数`
  )
  make(
    'div',
    bar,
    `矩阵 ${data.reviews.catalogCount} 项 · CDP 用例 ${data.ids.length} 项${data.reviews.priorityOutsidePilot ? ` · 同步清单中试点外 ${data.reviews.priorityOutsidePilot.length} 项` : ''}`
  )
  for (const [stage, item] of Object.entries(data.timing)) {
    const reviews = Object.values(data.reviews.results[stage] || {})
    const script = item.runs ? `${(item.elapsedMs / 1000).toFixed(1)} 秒` : '未验'
    const reviewCount = data.versions[stage]
      ? `${reviews.length}/${data.reviews.catalogCount}`
      : '版本未知'
    make(
      'small',
      bar,
      `${stages[stage]} · 脚本 ${script} · 已检视 ${reviewCount} · 已报异常 ${reviews.filter((r) => r.verdict !== '未发现遗漏').length} 项　`
    )
  }
  const button = make('button', bar, '只看试点')
  button.className = 'btn btn-secondary'
  button.onclick = () => {
    document.getElementById('reset').click()
    const q = document.getElementById('q')
    q.value = data.ids.join(' ')
    q.dispatchEvent(new Event('input'))
  }
  const versions = stageEntries.map(
    ([key, title]) => `${title} ${data.versions[key]?.slice(0, 11) || '版本未知'}`
  )
  make('small', bar, `　${versions.join('　')}　额度未知`)
  function annotate() {
    for (const id of data.reviews.catalogIds) {
      const cell = document.getElementById(id)?.querySelector('.expected')
      if (!cell || cell.querySelector('.evaluation')) {
        continue
      }
      const row = data.runs[id]
      const evaluation = make('div', cell)
      evaluation.className = 'evaluation'
      make('div', evaluation, `CDP 用例覆盖 · ${row ? '已有用例' : '暂无用例'}`)
      const verdicts = stageEntries.map(([stage, title]) => {
        const verdict = data.reviews.results[stage]?.[id]?.verdict
        return `${title} ${verdict ?? (data.versions[stage] ? '待检视' : '版本未知')}`
      })
      make('div', evaluation, `独立检视 · ${verdicts.join('　')}`)
      const observed = stageEntries.map(([stage, title]) => {
        const run = row?.[stage]
        const method =
          id === 'M084' && run ? `（${restartModes[run.restartMode] || '重启方式未知'}）` : ''
        return `${title} ${run?.status ?? (data.versions[stage] ? '未验' : '版本未知')}${method}`
      })
      make('div', evaluation, `实测 · ${observed.join('　')}`)
      if (row) {
        make(
          'div',
          evaluation,
          `实测对照 · 首轮 ${data.first.classification[id]} · 复测 ${data.repair.classification[id]}`
        )
      }
      const hasReview = stageEntries.some(([stage]) => data.reviews.results[stage]?.[id])
      if (!hasReview && !stageEntries.some(([stage]) => row?.[stage])) {
        continue
      }
      const details = make('details', evaluation)
      make('summary', details, '查看检视与实测证据')
      for (const [key, title] of stageEntries) {
        const review = data.reviews.results[key]?.[id]
        if (review) {
          make(
            'p',
            details,
            `${title}检视 · ${review.verdict} · ${review.reason} · ${review.evidence}`
          )
        }
        const run = row?.[key]
        if (!run) {
          continue
        }
        make(
          'p',
          details,
          `${title} · ${run.status} · ${
            run.end ? `${((run.end - run.start) / 1000).toFixed(1)} 秒` : '中断'
          }`
        )
        make('p', details, run.steps.join(' → '))
        if (key !== 'base') {
          const diff = data[key].checks[id]
          for (const [type, titleText] of Object.entries({
            regressed: '新增失败',
            existing: '既有失败',
            recovered: '恢复',
            unverified: '缺少对照'
          })) {
            if (diff[type].length) {
              make('p', details, `${titleText} · ${diff[type].join('、')}`)
            }
          }
        }
        if (run.block) {
          make('p', details, run.block)
        }
        for (const item of run.issues ?? []) {
          make('p', details, `${item.label} · ${item.reason}`)
        }
        for (const event of run.events ?? []) {
          make('p', details, `${event.label} · ${JSON.stringify(event.actual)}`)
        }
        for (const check of run.checks) {
          const line = make('details', details)
          make('summary', line, `${check.ok ? '✓ ' : '✗ '}${check.label}`)
          make('p', line, JSON.stringify(check.actual)).style.overflowWrap = 'anywhere'
        }
        for (const shot of run.shots) {
          const a = make('a', details, `${shot.label} ↗　`)
          a.href = `${key}/${id}/${shot.file}`
          a.target = '_blank'
          a.rel = 'noopener'
          const img = make('img', a)
          img.alt = shot.label
          img.loading = 'lazy'
          img.src = a.href
          img.style.cssText = 'width:100%;max-width:420px;display:block;margin:6px 0 12px'
        }
      }
    }
  }
  new MutationObserver(annotate).observe(document.getElementById('content'), { childList: true })
  annotate()
})()
