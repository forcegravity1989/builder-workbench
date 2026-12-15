;(function () {
  const data = JSON.parse(document.getElementById('eval-data').textContent)
  const stages = { base: '同步前', first: '同步后首次', repair: '修复复测' }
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
  make('strong', bar, '自研功能保留率 · 五项试点（非全量）')
  for (const stage of ['first', 'repair']) {
    const metric = data[stage]
    make(
      'div',
      bar,
      `${stages[stage]} · ${metric.rate === null ? '未知' : `${metric.rate}%`}　已证实保留 ${
        metric.kept.length
      } / 同步前可用 ${metric.base.length}　含新增失败子项 ${
        metric.regressed.join('、') || '无已确认项'
      }　待验证 ${metric.unknown.length}　基线未知 ${metric.baselineUnknown.length}`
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
  const versions = Object.entries(stages).map(
    ([key, title]) => `${title} ${data.versions[key]?.slice(0, 11) || '未验'}`
  )
  make('small', bar, `　${versions.join('　')}　额度未知`)
  function annotate() {
    for (const id of data.ids) {
      const cell = document.getElementById(id)?.querySelector('.expected')
      if (!cell || cell.querySelector('.evaluation')) {
        continue
      }
      const details = make('details', cell)
      details.className = 'evaluation'
      const row = data.runs[id]
      make(
        'summary',
        details,
        `首轮 ${data.first.classification[id]} · 复测 ${
          data.repair.classification[id]
        } · ${Object.keys(stages)
          .map((s) => row[s]?.status || '未验')
          .join(' → ')}`
      )
      for (const [key, title] of Object.entries(stages)) {
        const run = row[key]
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
