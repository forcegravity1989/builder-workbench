import { resolve } from 'node:path'
export function extend(source) {
  const edits = [
    [
      'useOnboardingFlow(onboarding, onOnboardingChange)',
      'useProposal(useOnboardingFlow(onboarding, onOnboardingChange), onOnboardingChange)'
    ],
    ['stepTooltipLabels[step.id].value', 'step.label ?? stepTooltipLabels[step.id].value'],
    ['stepCopy[currentStep.id]', 'flow.copy ?? stepCopy[currentStep.id]'],
    [
      "{currentStep.id === 'agent' && (",
      "<Proposal flow={flow} />{currentStep.id === 'agent' && ("
    ],
    ['primaryLabel={footerPrimaryLabel}', 'primaryLabel={flow.primary ?? footerPrimaryLabel}'],
    ['              showPrimary', '              showPrimary={!flow.hidePrimary}'],
    ['ref={stepFades.ref}', 'key={currentStep.id} ref={stepFades.ref}']
  ]
  for (const [before, after] of edits) {
    if (!source.includes(before)) {
      throw new Error(`向导基线已变化 ${before}`)
    }
    source = source.replace(before, after)
  }
  return `import {Proposal,useProposal} from '${resolve('proposal.jsx').replaceAll('\\', '/')}'\n${
    source
  }`
}
export function review(html) {
  return html.replace('现状原型', '改版提案').replace(
    /<aside>[\s\S]*?<\/aside>/,
    `<aside>
<strong>首装引导 · 改版评审</strong>
<p>点击进度条可跳步。安装、登录、文件与会话均使用示例数据，刷新重置。工作区直达场景已准备好代理和项目。</p>
<a href="next.html">从头体验</a>
<a href="?step=2">02　安装 Claude Code 与建木接入</a>
<a href="?step=2&installed">02　已有 Claude 配置</a>
<a href="?step=2&fail">02　下载失败与重试</a>
<a href="?step=2&key">02　建木未分配密钥</a>
<a href="?step=7">07　添加项目与目录群组</a>
<a href="?step=8">08　创建工作树</a>
<a href="?step=8&history">08　恢复历史会话与缺失的工作树</a>
<a href="index.html">对照现状稿</a></aside>`
  )
}
