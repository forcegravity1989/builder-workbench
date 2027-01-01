import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult
} from '@playwright/test/reporter'

function html(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function checkout() {
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    })
  const head = git('rev-parse', 'HEAD').trim()
  const status = git('status', '--porcelain=v1', '-z', '--untracked-files=normal')
  // The verification runner checks the app build. Also pin the inputs behind this report.
  const inputs = [
    'tests',
    '.claude/skills/orca-sync/scripts',
    '.claude/skills/orca-sync-eval',
    'src',
    'config',
    'package.json',
    'pnpm-lock.yaml',
    'ref/orca-customizations',
    'docs/04-design-system',
    '.claude/skills/workbench-start/scripts'
  ]
  const hash = createHash('sha256').update(head).update(status)
  hash.update(git('diff', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD', '--', ...inputs))
  for (const name of git('ls-files', '--others', '--exclude-standard', '-z', '--', ...inputs)
    .split('\0')
    .filter(Boolean)) {
    hash
      .update(name)
      .update('\0')
      .update(readFileSync(path.resolve(__dirname, '../../..', name)))
  }
  return { head, dirty: !!status, fingerprint: hash.digest('hex') }
}

type Step = {
  warning?: boolean
  action: string
  conditions?: string[]
  expected: string
  actual?: string
  full?: string
  guest?: string
  detail?: string
  comparisons?: { label: string; path: string }[]
}

function collect(result: TestResult) {
  const steps: Step[] = []
  for (const a of result.attachments) {
    const step = steps.at(-1)
    if (a.name === '预期' && a.body) {
      const { action, expected } = JSON.parse(a.body.toString())
      steps.push({ action, expected })
    } else if (step && a.name === '实测' && a.body) {
      step.actual = a.body.toString()
    } else if (step && a.name === '已核对条件' && a.body) {
      const { action, ids } = JSON.parse(a.body.toString())
      if (step.actual && step.action === action) {
        step.conditions = ids
      }
    } else if (step && a.name === '截图待复核') {
      step.warning = true
    } else if (step && a.contentType === 'image/png' && a.path && result.status === 'passed') {
      if (a.name === `全屏-${step.action}`) {
        step.full = a.path
      }
      if (a.name === `网页-${step.action}`) {
        step.guest = a.path
      }
      if (a.name === `局部-${step.action}`) {
        step.detail = a.path
      }
      const prefix = `对照-${step.action} · `
      if (a.name.startsWith(prefix)) {
        step.comparisons ??= []
        step.comparisons.push({ label: a.name.slice(prefix.length), path: a.path })
      }
    }
  }
  return steps
}

function image(file: string, alt: string) {
  return `<img alt="${html(alt)}" src="data:image/png;base64,${readFileSync(file).toString('base64')}">`
}

function panels(id: string, steps: Step[], pre: string) {
  if (!steps.length) {
    return `<p>前提　${pre}</p>`
  }
  const tabs = steps
    .map(
      (step, i) =>
        `<input type="radio" name="${id}" id="${id}-${i}" ${i === steps.length - 1 ? 'checked' : ''}><label for="${id}-${i}">${i + 1}　${html(step.action)}</label>`
    )
    .join('')
  const figures = steps
    .map(
      ({ action, expected, actual, full, detail, guest, warning, comparisons }) =>
        `<figure class="${full || guest || detail ? 'visual' : 'text'}"><div><h3>${html(action)}</h3><b>前提</b>${pre}<b>预期</b>${html(expected)}<b>实测</b>${html(actual ?? '未取得实测结果')}${warning ? '<p class="bad">截图目标可能移动或被遮挡，请核对原图。</p>' : ''}</div>
 <div>${full ? `<label>原始尺寸（可滚动）<input type="checkbox"><span>${image(full, `全屏-${action}`)}</span></label>` : ''}
 ${guest ? `<details open><summary>内置网页单独取图</summary>${image(guest, `网页-${action}`)}</details>` : ''}
 ${detail ? `<details><summary>查看局部细节</summary>${image(detail, `局部-${action}`)}</details>` : ''}
 ${(comparisons ?? []).map((item) => `<details><summary>${html(item.label)}</summary>${image(item.path, item.label)}</details>`).join('')}</div></figure>`
    )
    .join('')
  return `<section>${tabs}${figures}</section>`
}

type Point = { id: string; label: string; expected: string; conditions: Record<string, string> }

function scopeOf(test: TestCase, point: Point, steps: Step[], passed: boolean) {
  const names = Object.entries(point.conditions)
  if (!names.length) {
    if (!test.annotations.some((a) => a.type === `验收条件/${point.id}`)) {
      return ''
    }
    names.push(['', '本项操作'])
  }
  const rows: string[] = []
  const rest: string[] = []
  for (const [key, label] of names) {
    const id = key ? `${point.id}/${key}` : point.id
    const note = test.annotations.find((a) => a.type === `验收条件/${id}`)
    if (!note?.description) {
      rest.push(html(label))
      continue
    }
    const observed = steps.filter((step) => step.conditions?.includes(id))
    const complete = passed && JSON.stringify(observed.map((s) => s.action)) === note.description
    const result = complete ? '关联步骤通过' : '关联步骤未完整通过'
    const order = observed.map((step) => steps.indexOf(step) + 1).join('、')
    rows.push(
      `<p data-condition="${html(id)}"><b>${result}</b>　${html(label)}${order ? ` · 第 ${order} 步` : ''}</p>`
    )
  }
  if (!rows.length) {
    return '<p>仅关联修改点，未登记具体验收条件。</p>'
  }
  return (
    rows.join('') +
    (rest.length
      ? `<details class="untested"><summary>本例未验的其他条件（${rest.length}）</summary>${rest.join('、')}</details>`
      : '')
  )
}

function render(
  test: TestCase,
  result: TestResult,
  steps: Step[],
  points: Point[],
  single: boolean
) {
  const note = (type: string) =>
    html(test.annotations.find((a) => a.type === type)?.description ?? '')
  const passed = result.status === 'passed'
  const warning = steps.some((s) => s.warning)
  const scene = result.attachments.some((a) => a.name === '失败现场' && a.path)
  const evidence =
    result.status === 'skipped' || note('环境') === '普通脚本'
      ? ''
      : scene
        ? '失败现场已保留在本机。'
        : '未取得失败现场图。'
  const failure =
    result.status === 'timedOut'
      ? '执行超时'
      : result.status === 'skipped'
        ? '未执行'
        : result.status === 'interrupted'
          ? '执行中断'
          : '执行失败'
  const step = result.steps.find((s) => s.category === 'test.step' && s.error)
  const message = result.error?.message ?? ''
  const cause = /timeout|timed out/i.test(message)
    ? '等待操作或结果超时'
    : /expect\(|Expected:|出现次数|Git 分支与提交/.test(message)
      ? '实测与预期不符'
      : failure
  const cleanup = result.steps.some(
    (s) => s.category === 'hook' && s.error && /After Hooks|Worker Cleanup/.test(s.title)
  )
  const stage = step
    ? `「${step.title}」`
    : !steps.length
      ? '准备场景时'
      : cleanup
        ? '核对完成后，收尾时'
        : '最后记录的操作之后'
  const safe = `${stage}${cause}。${evidence}详情见本机 Playwright 报告。`

  const [id, ...title] = test.title.split(' · ')
  const state = passed ? '通过' : result.status === 'skipped' ? '未执行' : '未通过'
  const criteria = points
    .map(
      (p) => `<p><b>${html(p.label)}</b>　${html(p.expected)}</p>${scopeOf(test, p, steps, passed)}`
    )
    .join('')
  return `<article id="case-${html(test.id)}" data-state="${state}" data-module="${note('模块')}" data-type="${note('改动类型')}" data-env="${note('环境')}" data-points="${html(JSON.stringify(points.map(({ id, label }) => [id, label])))}">
 <details class="case" ${single || state === '未通过' ? 'open' : ''}><summary><strong class="${passed ? 'ok' : 'bad'}">${passed ? '通过' : failure}</strong> ${html(title.join(' · '))} <small>${html(id)} · ${note('环境') === '普通脚本' ? '普通脚本' : '真机'}</small>${warning ? '<small class="bad">截图待复核</small>' : ''}</summary><header><small> ${note('模块')}${note('关联操作') ? ` / ${note('关联操作')}` : ''}　<em>${note('改动类型')}</em></small>
 <strong class="${passed ? 'ok' : 'bad'}">${passed ? '通过' : failure} · ${(result.duration / 1000).toFixed(1)} 秒</strong></header>
 <p class="lead">${note('场景')}</p>
 <details class="basis"><summary>逐项查看验收条件与改动依据</summary>${note('改动依据')}${criteria}</details>
 ${panels(html(test.id), steps, note('前提'))}
 ${passed ? '' : `<p class="bad">${html(safe)}</p>`}
 <footer>环境　${note('环境')}　·　${note('范围')}</footer></details></article>`
}

// Freeze the full inventory before running even when Playwright selected only one case.
function loadMatrix() {
  return execFileSync(process.execPath, ['tests/monica-e2e/inventory.mjs', '--matrix', '-'], {
    cwd: path.resolve(__dirname, '../../..'),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
}

export default class Review implements Reporter {
  private readonly start = checkout()
  private readonly matrix = loadMatrix()
  private sections: string[] = []
  private selected = 0
  private invalid = ''
  private outcomes = new Map<string, { anchor: string; state: string }>()
  onBegin(_config: FullConfig, suite: Suite) {
    this.selected = new Set(suite.allTests().map((test) => test.title.split(' · ')[0])).size
  }
  private maxSteps = 0
  private out: string
  constructor(options: { out: string }) {
    this.out = options.out
  }
  onTestEnd(test: TestCase, result: TestResult) {
    const key = test.title.split(' · ')[0]
    if (this.outcomes.has(key) || result.retry > 0 || test.repeatEachIndex > 0) {
      this.invalid = '同一用例重复执行，请关闭重试并分轮复跑。本轮结果不可采信。'
      return
    }
    const steps = collect(result)
    if (
      result.status === 'passed' &&
      test.annotations.some(
        (note) =>
          note.type === '环境' &&
          [
            '普通脚本',
            '专用剪贴板',
            '本机克隆',
            '企业网络专机',
            '隔离安装版',
            '离线命令行专机'
          ].includes(note.description ?? '')
      )
    ) {
      const conditions = test.annotations.filter((a) => a.type.startsWith('验收条件/'))
      if (
        !conditions.length ||
        !steps.length ||
        steps.some((s) => !s.actual?.trim() || !s.expected?.trim()) ||
        conditions.some(
          (note) =>
            JSON.stringify(
              steps
                .filter((s) => s.conditions?.includes(note.type.slice('验收条件/'.length)))
                .map((s) => s.action)
            ) !== note.description
        )
      ) {
        this.invalid = '缺少实际结果或关联步骤，不能判为通过。'
      }
    }
    this.maxSteps = Math.max(this.maxSteps, steps.length)
    const points: Point[] = []
    for (const note of test.annotations) {
      if (note.type !== '修改点' || !note.description) {
        continue
      }
      const id = note.description
      const change = test.annotations.find((a) => a.type === `判据/${id}`)
      if (!change?.description) {
        throw new Error(`未找到修改点判据 ${id}`)
      }
      const data: unknown = JSON.parse(change.description)
      if (
        !Array.isArray(data) ||
        data.length !== 3 ||
        !data.slice(0, 2).every((value) => typeof value === 'string' && value.trim()) ||
        !data[2] ||
        typeof data[2] !== 'object' ||
        Array.isArray(data[2]) ||
        !Object.values(data[2]).every((value) => typeof value === 'string' && value.trim())
      ) {
        throw new Error(`修改点判据格式无效 ${id}`)
      }
      const [label, expected, conditions] = data
      points.push({ id, label, expected, conditions })
    }
    this.sections.push(render(test, result, steps, points, this.selected === 1))
    const state =
      result.status === 'passed' ? '通过' : result.status === 'skipped' ? '未执行' : '未通过'
    this.outcomes.set(key, { anchor: test.id, state })
  }
  onEnd(run: FullResult) {
    const end = checkout()
    const changed = this.start.fingerprint !== end.fingerprint
    const version =
      this.start.head.slice(0, 12) +
      (this.start.dirty ? ' · 有未提交或未跟踪的文件' : ' · 工作树干净')

    const css = readFileSync(path.join(__dirname, 'review.css'), 'utf8')
    const selectors = Array.from(
      { length: this.maxSteps },
      (_, i) =>
        `section>input:nth-of-type(${i + 1}):checked~figure:nth-of-type(${i + 1}){display:grid}`
    ).join('')
    const script = readFileSync(path.join(__dirname, 'review.js'), 'utf8').replace(/\r\n/g, '\n')
    const digest = createHash('sha256').update(script).digest('base64')
    const file = path.join(this.out, 'review.html')
    mkdirSync(this.out, { recursive: true })
    const records = [...this.outcomes.values()]
    const executed = records.filter((r) => r.state !== '未执行').length
    const passed = records.filter((r) => r.state === '通过').length
    const seconds = Math.round(run.duration / 1000)
    const elapsed =
      seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
    const remaining = this.selected - executed
    const failed = executed - passed
    const extra =
      (failed ? ` · 未通过 ${failed}` : '') + (remaining ? ` · 未执行 ${remaining}` : '')
    const summary =
      this.invalid ||
      (changed
        ? '运行中版本变化，结果不可采信'
        : `选中 ${this.selected} · 执行 ${executed} · 通过 ${passed}${extra} · ${elapsed}${run.status === 'passed' ? '' : ' · 整轮未成功'}`)
    const runData = JSON.stringify({
      summary,
      cases: changed || this.invalid ? {} : Object.fromEntries(this.outcomes)
    }).replaceAll('<', '\\u003c')
    const main = '<main class="wrap">'
    if (!this.matrix.includes(main)) {
      throw new Error('离线矩阵缺少报告入口')
    }
    writeFileSync(
      path.join(this.out, 'matrix.html'),
      this.matrix.replace(
        main,
        () => `${main}<script type="application/json" id="run-data">${runData}</script>`
      )
    )

    writeFileSync(
      path.join(this.out, 'revision.json'),
      JSON.stringify(
        { start: this.start, end, changed, invalid: this.invalid || undefined },
        null,
        2
      )
    )
    writeFileSync(
      file,
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${digest}'">
 <title>Monica · 工作台行为复核</title>
 <style>${css}${selectors}</style>
 <main><header><h1>Monica　工作台验证</h1><strong>${html(summary)}</strong></header>
 <div class="meta"><small title="${this.start.head}">${process.platform === 'win32' ? 'Windows' : process.platform} · ${version} · ${run.startTime.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 北京时间</small><a href="matrix.html">产品行为矩阵 ↗</a></div>
 ${changed ? '<p class="bad">运行期间版本、工作树状态或测试资料有变化，本轮不可作为该提交的验收证据。</p>' : ''}
 <form hidden><input type="search" placeholder="搜索用例或编号" aria-label="搜索用例或编号">
 <select name="state" aria-label="结果"><option value="">全部结果</option></select>
 <select name="module" aria-label="模块"><option value="">全部模块</option></select>
 <select name="type" aria-label="改动类型"><option value="">改动类型</option></select>
 <select name="points" aria-label="修改点"><option value="">修改点</option></select>
 <select name="env" aria-label="环境"><option value="">全部环境</option></select>
 <button type="button">重置</button><output></output></form>
 ${run.status === 'passed' && this.sections.length ? '' : '<p class="bad">本轮未成功完成，请同时检查运行日志和环境清理结果。</p>'}
 ${this.invalid ? `<p class="bad">${html(this.invalid)}</p>` : this.sections.join('')}</main><script>${script}</script></html>`
    )
    console.log('中文报告', file)
    if (changed || this.invalid) {
      return { status: 'failed' as const }
    }
  }
}
