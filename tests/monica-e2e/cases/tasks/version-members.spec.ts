import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { notes } from '../../support/version-projects'
import { memberVersionTest as test, memberVersion } from '../../support/task-version-members'

const first = '从父目录项目卡打开版本任务'
const only = '取消甲，只保留乙的目标议题'
const prompt = '直接点击列表中乙的开工按钮'
const add = '确认添加乙并继续'
const back = '退出创建窗口，查看手选仓库和列表'
const reenter = '从项目墙的原项目卡重新打开版本任务'

test(
  'M232-01 · 补加成员仓后仍只看手选的乙，从原卡重新进入才恢复甲乙',
  notes(
    'M232',
    { 'selection/replace': [only, prompt, add, back], 'selection/return': reenter },
    '从项目卡的版本任务列表开工，查看补加仓库前后及重新进入时的筛选。',
    '甲 member-alpha 与乙 member-beta 仅登记在父项目 Business，两仓各有同号的目标议题。另有两个不同平台的独立仓。',
    '用隔离的计划读取和 GitHub 响应验证原生筛选、真实成员路径登记和创建器。保留待恢复判据，未创建工作树或访问外部服务。',
    true,
    { M218: { 'scope/card': [first, only], 'scope/start': [prompt, add] } }
  ),
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const ui = await memberVersion(page, electronApp, projects)
    const proof = await evidence(page, info)
    const card = ['M218/scope/card']
    const replace = ['M232/selection/replace']
    const both = ['M218/scope/start', ...replace]
    try {
      await proof.check(
        first,
        '只预选甲乙，显示同号的两条不同议题，两个独立仓均不选。',
        ui.picker,
        ui.enter,
        card
      )
      await proof.check(
        only,
        '只有乙被选中，甲的议题消失，成员没有独立登记。',
        ui.beta,
        ui.narrow,
        [...card, ...replace]
      )
      await proof.check(
        prompt,
        '提示单独添加乙，确认前没有新增登记或弹出创建器。',
        ui.prompt,
        ui.start,
        both
      )
      await proof.check(
        add,
        '乙按原路径与远端新增一次，创建器仍指向乙的版本、目标和第 31 号议题。',
        ui.dialog,
        ui.admit,
        both
      )
      await proof.check(
        back,
        '新编号接替乙的成员编号，仍只选乙，只看到乙的议题。',
        ui.picker,
        ui.back,
        replace
      )
      await proof.check(reenter, '恢复预选甲乙，两个独立对照仓仍未选中。', ui.picker, ui.enter, [
        'M232/selection/return'
      ])
    } finally {
      await proof.close()
      await ui.close(info)
    }
  }
)

const globalFirst = '从全局任务手动选中独立仓，离开后重新打开'
const version = '从 Business 卡片打开有目标议题的版本，改选乙'
const restore = '离开版本，重新从全局任务查看原来的独立仓'

test(
  'M068-02 · 在版本任务只看乙，回到全局时恢复先前的独立仓',
  notes(
    'M068',
    { 'scope/global': [globalFirst, restore], 'scope/version': [version, restore] },
    '先在全局换仓并复查，再在父项目版本内选择一个成员，最后回全局。',
    '项目 Business 的甲乙均有版本任务，独立对照仓不在该版本内。',
    '使用隔离任务响应，检查原生任务页的选择、范围与可见列表。版本从项目卡进入，未覆盖单个目标详情入口。',
    true
  ),
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const ui = await memberVersion(page, electronApp, projects)
    const proof = await evidence(page, info)
    async function verify() {
      await expect(ui.other).toBeVisible()
      await expect(ui.beta).toHaveCount(0)
      await expect(ui.alpha).toHaveCount(0)
      await ui.selected(['project-A'])
      expect(await ui.scope()).toBeFalsy()
      return `未限定版本，只选中 ${await ui.picker.innerText()}，议题「${await ui.other.innerText()}」。`
    }
    try {
      await proof.check(
        globalFirst,
        '只有独立仓 project-A 被选中，重进仍能看到独立项目议题。',
        ui.other,
        async () => {
          await ui.global.click()
          await expect(ui.other).toBeVisible()
          await ui.picker.click()
          const choice = ui.choice('member-alpha')
          await choice.click()
          await ui.choice('project-A').click()
          await expect(ui.other).toHaveCount(0)
          await ui.choice('project-A').click()
          await choice.click()
          await page.keyboard.press('Escape')
          await verify()
          await ui.wall.click()
          await ui.global.click()
          return verify()
        },
        ['M068/scope/global']
      )
      await proof.check(
        version,
        '版本内原先只选甲乙，改为只选乙，不显示独立仓议题。',
        ui.beta,
        async () => {
          await ui.enter()
          return ui.narrow()
        },
        ['M068/scope/version']
      )
      await proof.check(
        restore,
        '全局恢复仅勾选独立仓，不再显示版本任务。',
        ui.other,
        async () => {
          await ui.wall.click()
          await ui.global.click()
          return verify()
        },
        ['M068/scope/version', 'M068/scope/global']
      )
    } finally {
      await proof.close()
      await ui.close(info)
    }
  }
)
