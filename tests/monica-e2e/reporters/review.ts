import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'

function html(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

type Step = { action: string; expected: string; actual?: string; full?: string; detail?: string }

function collect(result: TestResult) {
  const steps: Step[] = []
  for (const a of result.attachments) {
    const step = steps.at(-1)
    if (a.name === '预期' && a.body) {
      const { action, expected } = JSON.parse(a.body.toString())
      steps.push({ action, expected })
    } else if (step && a.name === '实测' && a.body) {
      step.actual = a.body.toString()
    } else if (step && a.contentType === 'image/png' && a.path && result.status === 'passed') {
      if (a.name === `全屏-${step.action}`) {
        step.full = a.path
      }
      if (a.name === `局部-${step.action}`) {
        step.detail = a.path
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
      ({ action, expected, actual, full, detail }) =>
        `<figure><div><h3>${html(action)}</h3><b>前提</b>${pre}<b>预期</b>${html(expected)}<b>实测</b>${html(actual ?? '未取得实测结果')}</div>
 <div>${full ? `<label>原始尺寸（可滚动）<input type="checkbox"><span>${image(full, `全屏-${action}`)}</span></label>` : ''}
 ${detail ? `<details><summary>查看局部细节</summary>${image(detail, `局部-${action}`)}</details>` : ''}</div></figure>`
    )
    .join('')
  return `<section>${tabs}${figures}</section>`
}

function render(test: TestCase, result: TestResult, steps: Step[]) {
  const note = (type: string) =>
    html(test.annotations.find((a) => a.type === type)?.description ?? '')
  const passed = result.status === 'passed'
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
  const safe = `${step ? `「${step.title}」` : '场景准备、执行或清理期间'}${cause}。详情见本机 Playwright 报告。`

  const [id, ...title] = test.title.split(' · ')
  return `<article id="case-${html(test.id)}"><header><small> ${note('模块')}${note('关联操作') ? ` / ${note('关联操作')}` : ''}　<em>${note('改动类型')}</em></small>
 <strong class="${passed ? 'ok' : 'bad'}">${passed ? '通过' : failure} · ${(result.duration / 1000).toFixed(1)} 秒</strong></header>
 <h2>${html(title.join(' · '))}　<small>${html(id)}</small></h2><p class="lead">${note('场景')}</p>
 <aside>改动依据　${note('改动依据')}</aside>
 ${panels(html(test.id), steps, note('前提'))}
 ${passed ? `<strong class="ok">本轮结果　</strong>${html(steps.at(-1)?.actual ?? '')}` : `<p class="bad">${html(safe)}</p>`}
 <footer>环境　${note('环境')}　·　${note('范围')}</footer></article>`
}

export default class Review implements Reporter {
  private links: string[] = []
  private coverage = new Map<string, { label: string; expected: string; links: string[] }>()
  private sections: string[] = []
  private count = 0
  private maxSteps = 0
  private out: string
  constructor(options: { out: string }) {
    this.out = options.out
  }
  onTestEnd(test: TestCase, result: TestResult) {
    const steps = collect(result)
    this.maxSteps = Math.max(this.maxSteps, steps.length)
    this.links.push(`<a href="#case-${html(test.id)}">${html(test.title)}</a>`)
    this.sections.push(render(test, result, steps))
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
        data.length !== 2 ||
        !data.every((value) => typeof value === 'string' && value.trim())
      ) {
        throw new Error(`修改点判据格式无效 ${id}`)
      }
      const [label, expected] = data
      const links: string[] = []
      const entry = this.coverage.get(id) ?? { label, expected, links }
      const state =
        result.status === 'passed' ? '通过' : result.status === 'skipped' ? '未执行' : '未通过'
      entry.links.push(
        `<a href="#case-${html(test.id)}">${html(test.title.split(' · ')[0])} · ${state}</a>`
      )
      this.coverage.set(id, entry)
    }
    if (result.status === 'passed') {
      this.count++
    }
  }
  onEnd(run: FullResult) {
    const version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8'
    }).trim()
    const css = readFileSync(path.join(__dirname, 'review.css'), 'utf8')
    const selectors = Array.from(
      { length: this.maxSteps },
      (_, i) =>
        `section>input:nth-of-type(${i + 1}):checked~figure:nth-of-type(${i + 1}){display:grid}`
    ).join('')
    const coverage = [...this.coverage.values()]
      .map(
        ({ label, expected, links }) =>
          `<p><b>${html(label)}</b>　${html(expected)}<br>${links.join('　')}</p>`
      )
      .join('')
    const file = path.join(this.out, 'review.html')
    mkdirSync(this.out, { recursive: true })
    writeFileSync(
      file,
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
 <title>Monica · 工作台行为复核</title>
 <style>${css}${selectors}</style>
 <main><header><h1>Monica　工作台真机测试</h1><strong>${this.count} / ${this.sections.length} 通过</strong></header>
 <nav>${process.platform === 'win32' ? 'Windows' : process.platform} · ${version} · ${run.startTime.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 北京时间　${this.links.join('')}</nav>
 ${run.status === 'passed' && this.sections.length ? '' : '<p class="bad">本轮未成功完成，请同时检查运行日志和环境清理结果。</p>'}
 ${coverage ? `<article class="coverage"><h3>本轮用例关联的修改点</h3><small>结果只对应各用例的验证范围。共用用例在总数中只算一次。</small>${coverage}</article>` : ''}
 ${this.sections.join('')}</main></html>`
    )
    console.log('中文报告', file)
  }
}
