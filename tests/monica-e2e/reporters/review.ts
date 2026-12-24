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
function render(test: TestCase, result: TestResult) {
  const note = (type: string) =>
    html(test.annotations.find((a) => a.type === type)?.description ?? '')
  const passed = result.status === 'passed'
  const content = result.attachments
    .map((a) => {
      if (a.name === '预期' && a.body) {
        const { action, expected } = JSON.parse(a.body.toString())
        return `<h3>${html(action)}</h3><p>预期　${html(expected)}</p>`
      }
      if (a.name === '实测' && a.body) {
        return `<p>实测　${html(a.body.toString())}</p>`
      }
      if (a.contentType !== 'image/png' || !a.path || !a.name.startsWith('局部-')) {
        return ''
      }
      return `<img alt="${html(a.name)}" src="data:image/png;base64,${readFileSync(a.path).toString('base64')}">`
    })
    .join('')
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
  return `<article id="case-${test.id}"><strong class="${passed ? 'ok' : 'bad'}">${passed ? '通过' : failure} · ${(result.duration / 1000).toFixed(1)} 秒</strong><h2>${html(test.title)}</h2><p>环境　${note('环境')}</p><p>前提　${note('前提')}</p><aside>${note('范围')}</aside>${content}${passed ? '' : `<p class="bad">${html(safe)}</p>`}</article>`
}

export default class Review implements Reporter {
  private links: string[] = []
  private sections: string[] = []
  private count = 0
  private out: string
  constructor(options: { out: string }) {
    this.out = options.out
  }
  onTestEnd(test: TestCase, result: TestResult) {
    this.links.push(
      `<li><a href="#case-${test.id}">${html(test.title)}</a> · ${result.status === 'passed' ? '通过' : '未通过'}</li>`
    )
    this.sections.push(render(test, result))
    if (result.status === 'passed') {
      this.count++
    }
  }
  onEnd(run: FullResult) {
    const version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8'
    }).trim()
    const file = path.join(this.out, 'review.html')
    mkdirSync(this.out, { recursive: true })
    writeFileSync(
      file,
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
 <title>Monica · 工作台行为复核</title>
 <style>body{font:16px/1.65 system-ui,sans-serif;background:#eff4f7;color:#12283b;max-width:880px;margin:36px auto;padding:0 16px;overflow-wrap:anywhere}
 a{color:#14486f}article{background:white;border-radius:14px;padding:clamp(16px,4vw,36px);margin:20px 0}h1,h2{line-height:1.35}h3{border-top:1px solid #cbd5df;padding-top:22px;margin-top:28px}p{margin:8px 0}aside{padding:12px;background:#edf3fc}img{display:block;max-width:100%;margin:14px 0;border:1px solid #cad5df;box-sizing:border-box}.ok{color:#00563c}.bad{color:#982020;font-weight:bold}</style>
 <main>MONICA　/　工作台真机测试　·　${version}　·　${run.startTime.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 北京时间
 <h1>本轮通过 ${this.count} / ${this.sections.length} 个场景</h1>
 ${run.status === 'passed' && this.sections.length ? '' : '<p class="bad">本轮未成功完成，请同时检查运行日志和环境清理结果。</p>'}
 仅统计本轮执行的场景。完整窗口及失败现场见本机 Playwright 报告。<ol>${this.links.join('')}</ol>${this.sections.join('')}</main></html>`
    )
    console.log('中文报告', file)
  }
}
