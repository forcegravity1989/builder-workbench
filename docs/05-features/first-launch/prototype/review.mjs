import { resolve } from 'node:path'
export function revise(source) {
  return `import {Proposal,useProposal} from '${resolve('revision.jsx').replaceAll(
    '\\',
    '/'
  )}'\n${source
    .replace(/^import .*workbench\/first-launch\/.*$/gm, '')
    .replace(
      'useFirstLaunch(flow, firstLaunch && workbenchShell)',
      'useProposal(flow,onOnboardingChange)'
    )
    .replace('const { currentStep } = flow', 'const { currentStep } = launch')
    .replace('onJump={launch.jump}', 'onJump={launch.jumpToStep}')
    .replace(
      /{launch.page === 'team' \?[\s\S]*?{showTreatment \? \(/,
      '{launch.copy ? <Proposal flow={launch}/> : (<> {showTreatment ? ('
    )
    .replace(/<ClaudeSetup[\s\S]*?<\/ClaudeSetup>/, 'null')
    .replace(/showPrimary={[\s\S]*?primaryBusy=/, 'showPrimary={!launch.hidePrimary} primaryBusy=')
    .replace(
      'primaryLabel={footerPrimaryLabel}',
      'primaryLabel={launch.primary ?? footerPrimaryLabel}'
    )}`
}
export function menu(html) {
  return html.replace('现状原型', '象牙色 · 评审稿').replace(
    /<aside>[\s\S]*?<\/aside>/,
    `<aside><strong>Monica · 首装引导评审</strong>
<p>代理同页配置，新增团队绑定，以项目墙和工作区完成首次操作。安装、授权、仓库、主机及会话均为模拟。刷新重置。</p>
<a href="review.html">从头体验</a>
<a href="?step=2">02　设置代理</a><a href="?step=2&installed">已有代理</a><a href="?step=2&fail&key">安装失败与未分配密钥</a>
<a href="?step=7">07　连接团队</a><a href="?step=7&offline">团队读取失败</a>
<a href="?step=8">08　单个项目与目录群组</a>
<a href="?step=9">09　工作区与历史会话</a>
<a href="?step=9&empty">首次使用 · 无历史</a>
<a href="next.html">对照上一版</a></aside>`
  )
}
