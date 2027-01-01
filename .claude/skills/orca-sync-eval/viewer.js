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
  bar.className = 'evaluation-summary'
  document.querySelector('main').prepend(bar)
  const current = data.versions.repair ? 'repair' : data.versions.first ? 'first' : 'base'
  const assessment = data.assessments[current]
  const inventory = data.reviews.inventory
  const findings = inventory?.findings ?? []
  const headline = make('div', bar)
  headline.className = 'eval-head'
  make('strong', headline, 'Monica · 同步独立评测')
  make('small', headline, data.frozenAt ? `评测已冻结 · ${data.frozenAt}` : '工作稿 · 尚未冻结')
  const summary = make('div', bar)
  summary.className = 'eval-grid'
  for (const stage of ['first', 'repair']) {
    const code = data.code?.[stage]
    if (!data.versions[stage]) {
      continue
    }
    const card = make('div', summary)
    make('small', card, `${stages[stage]} · W 源码保留率`)
    make('strong', card, code?.rate == null ? '未知' : `${code.rate}%`)
    if (!code) {
      make('p', card, '缺少本版独立代码核对，实测结果另列。')
      continue
    }
    make(
      'p',
      card,
      `保留 ${code.kept.length} · 回退 ${code.lost.length} · 既有缺口 ${code.existing.length} · 未核 ${code.pending.length}`
    )
    if (code.blockers.length) {
      make('p', card, code.blockers.join('、'))
    }
    for (const [title, keys] of [
      ['回退', code.lost],
      ['未还原的旧条件', code.missing],
      ['实测分歧', code.disputed],
      ['未核', code.pending],
      ['矩阵外待处理', code.outside]
    ]) {
      if (!keys.length) {
        continue
      }
      const detail = make('details', card)
      make('summary', detail, `${title} · ${keys.length}`)
      make('p', detail, keys.join('、'))
    }
  }
  const size = data.reviews.catalogCount
  const coverage = make('div', summary)
  make('small', coverage, `${stages[current]} · 完整实测覆盖`)
  make('strong', coverage, `${assessment.measured} / ${size}`)
  make(
    'span',
    coverage,
    `实测证据检视已判 ${assessment.checked} · 待人工 ${assessment.manual.length}`
  )
  if (data.reviews.priorityOutsidePilot === null) {
    make('p', bar, '未取得原始同步清单，无法与同步方对账。')
  }
  make(
    'p',
    bar,
    '源码保留率按同步前可用的 W 条件计算。未判条件和矩阵外风险单列，实测只证明实际核对的范围。'
  )
  make(
    'div',
    bar,
    `矩阵 ${size} 项 · 已登记 CDP 脚本 ${data.ids.length} 项 · ${stages[current]} · ${Object.entries(
      assessment.counts
    )
      .map(([label, n]) => `${label} ${n}`)
      .join('　')}`
  )
  const progress = make('details', bar)
  make(
    'summary',
    progress,
    inventory
      ? `增量提交已查 ${inventory.reviewed} / ${inventory.total} · 发现 ${
          findings.length
        } 项 · 清单外变更 ${data.reviews.missedByChecklist?.length ?? '未知'}`
      : '增量提交尚未独立盘点'
  )
  if (inventory?.missing.length) {
    make('p', progress, `待查提交 · ${inventory.missing.map((sha) => sha.slice(0, 11)).join('、')}`)
  }
  for (const row of findings) {
    make(
      'p',
      progress,
      [row.commit.slice(0, 11), row.id || '矩阵未登记', row.reason, row.evidence].join(' · ')
    )
  }
  if (data.reviews.missedByChecklist?.length) {
    make('p', progress, `清单外需交叉核对 · ${data.reviews.missedByChecklist.join('、')}`)
  }
  for (const [stage, stats] of Object.entries(data.assessments)) {
    if (stats.omissions.length) {
      make('p', bar, `${stages[stage]}检视发现同步遗漏 · ${stats.omissions.join('、')}`)
    }
  }
  const metrics = make('details', bar)
  make('summary', metrics, '查看脚本对照、检视进度与耗时')
  const rateText = (metric) => (metric.rate === null ? '未知' : `${metric.rate}%`)
  for (const stage of ['first', 'repair']) {
    const metric = data[stage]
    if (data.versions[stage]) {
      const sample = metric.verified
      make(
        'p',
        metrics,
        `${stages[stage]} · 可比实测样本 ${rateText(sample)} · 保持 ${sample.kept.length} / 同步前整项通过 ${sample.base.length}，待判 ${sample.pending.length}`
      )
    }
    make(
      'p',
      metrics,
      `${stages[stage]} · 脚本保持 ${metric.kept.length}/${
        metric.base.length
      } · 单机脚本比率 ${rateText(data.desktopOnly[stage])} · 缺基线 ${
        metric.baselineUnknown.length
      } · 待对照 ${metric.unknown.length} · 不可比 ${
        metric.incomparable.join('、') || '无'
      } · 新增失败子项涉及 ${metric.regressed.join('、') || '无'}`
    )
  }
  for (const id of data.dedicated) {
    const status = Object.keys(data.versions).map(
      (stage) => `${stages[stage]} ${data.runs[id][stage]?.status ?? '未验'}`
    )
    make('p', metrics, `专用环境局部用例 ${id} · ${status.join(' · ')} · 不计入脚本保持率`)
  }
  for (const [stage, item] of Object.entries(data.timing)) {
    const reviews = Object.values(data.reviews.results[stage] || {})
    const script = item.runs ? `${(item.elapsedMs / 1000).toFixed(1)} 秒` : '未验'
    const reviewCount = data.versions[stage]
      ? `${reviews.length}/${data.reviews.evidenceIds[stage].length}`
      : '版本未知'
    make(
      'small',
      metrics,
      `${stages[stage]} · 脚本 ${script} · 已检视 ${reviewCount} · 已报异常 ${reviews.filter((r) => r.verdict !== '未发现遗漏').length} 项　`
    )
  }
  const toolbar = make('div', bar)
  toolbar.className = 'toolbox'
  function filter(label, ids) {
    const button = make('button', toolbar, `${label} ${ids.length}`)
    button.type = 'button'
    button.disabled = !ids.length
    button.className = 'btn btn-secondary'
    button.onclick = () => {
      document.getElementById('reset').click()
      const q = document.getElementById('q')
      q.value = ids.join(' ')
      q.dispatchEvent(new Event('input'))
    }
  }
  filter('需要我上机', assessment.manual)
  filter('变更相关', data.reviews.priority)
  filter(
    '待重测',
    data.ids.filter((id) => ['失败', '阻断'].includes(data.runs[id][current]?.status))
  )
  filter('已有脚本', data.ids)
  filter(
    '待检视',
    (data.reviews.evidenceIds[current] ?? []).filter((id) => !data.reviews.results[current]?.[id])
  )
  const versions = stageEntries.map(
    ([key, title]) => `${title} ${data.versions[key]?.slice(0, 11) || '版本未知'}`
  )
  make(
    'small',
    bar,
    `工具 ${data.tool.slice(0, 11)}　矩阵 ${data.revision.slice(0, 11)}　${versions.join('　')}　额度未知`
  )
  function annotate() {
    for (const id of data.reviews.catalogIds) {
      const cell = document.getElementById(id)?.querySelector('.expected')
      if (!cell || cell.querySelector('.evaluation')) {
        continue
      }
      const row = data.runs[id]
      const evaluation = make('div', cell)
      evaluation.className = 'evaluation'
      const currentReview = data.reviews.results[current]?.[id]
      const decisions =
        data.code?.[current]?.evidence.filter((item) => item.key.startsWith(`${id}/`)) ?? []
      if (decisions.length) {
        const detail = make('details', evaluation)
        make('summary', detail, `源码核对 · ${decisions.length} 条`)
        for (const item of decisions) {
          make('p', detail, `${item.key} · ${item.status} · ${item.result}`)
        }
      }
      const manual = currentReview?.manual
      const latest = row?.[current]
      const mode = latest
        ? currentReview
          ? 'CDP + Sol'
          : 'CDP'
        : currentReview
          ? 'Sol 快检'
          : '待评测'
      const lead = make(
        'strong',
        evaluation,
        `${assessment.byId[id]} · ${mode}${row ? '' : ' · 暂无脚本'}`
      )
      if (assessment.byId[id] === '整项通过') {
        lead.className = 'eval-pass'
      }
      if (manual) {
        make('p', evaluation, `需要我上机 · ${manual.reason}`).className = 'eval-human'
        make('p', evaluation, manual.action)
      }
      if (currentReview) {
        make(
          'p',
          evaluation,
          (currentReview.cause ? `${currentReview.cause} · ` : '') + currentReview.reason
        )
      }
      if (latest?.topology) {
        make('p', evaluation, latest.topology === 'loopback' ? '单机多实例 · 跨机未验' : '物理双机')
      }
      if (latest?.block) {
        make('p', evaluation, latest.block)
      }
      const verdicts = stageEntries.map(([stage, title]) => {
        const verdict = data.reviews.results[stage]?.[id]?.verdict
        return `${title} ${verdict ?? (!data.versions[stage] ? '版本未知' : data.reviews.evidenceIds[stage].includes(id) ? '待检视' : '无实测原件')}`
      })
      make('div', evaluation, `实测检视 · ${verdicts.join('　')}`)
      const observed = stageEntries.map(([stage, title]) => {
        const run = row?.[stage]
        const method =
          id === 'M084' && run ? `（${restartModes[run.restartMode] || '重启方式未知'}）` : ''
        return `${title} ${run?.status ?? (data.versions[stage] ? '未验' : '版本未知')}${method}`
      })
      make('div', evaluation, `脚本 · ${observed.join('　')}`)
      if (row) {
        make(
          'div',
          evaluation,
          `脚本对照 · 首轮 ${data.first.classification[id]} · 复测 ${data.repair.classification[id]}`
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
            `${title}检视 · ${review.coverage} · ${review.verdict} · ${review.reason} · ${review.evidence}`
          )
        }
        if (review?.historyBasis) {
          make('p', details, `历史依据 · ${review.historyBasis}`)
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
          make('p', line, JSON.stringify(check.actual))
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
        }
      }
    }
  }
  new MutationObserver(annotate).observe(document.getElementById('content'), { childList: true })
  annotate()
})()
