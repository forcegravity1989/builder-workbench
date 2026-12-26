import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { prepareReveal } from '../../support/reveal-current'

const scenarios = [
  {
    title: 'M040-01 · 从折叠的版本目录找回当前计划工作区',
    point: 'version',
    action: '收起计划会话、版本、项目和整个版本区',
    before: '工作区卡片消失，当前工作树未切换。',
    after: '各层自动展开，版本下的季度计划进入视口并高亮。'
  },
  {
    title: 'M040-02 · 从已固定区找回计划工作区，保持版本折叠',
    point: 'pinned',
    action: '收起版本和已固定区',
    before: '两处都不再显示当前卡片。',
    after: '已固定区展开并高亮季度计划，版本保持折叠。'
  },
  {
    title: 'M040-03 · 先保留隐藏状态，再允许恢复版本目录并找回当前项',
    point: 'hidden',
    action: '隐藏版本目录并筛掉分离头工作树',
    before: '目录隐藏，普通列表也没有这张卡片。',
    after: '版本目录重新显示并定位高亮季度计划，分离头筛选保持开启。'
  }
] as const

for (const { title, point, action, before, after } of scenarios) {
  const pinned = point === 'pinned'
  test(
    title,
    {
      annotation: [
        ...pointNotes('M040', [point]),
        { type: '场景', description: `${action}，再用「显示当前项」找回原工作区。${after}` },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: `主窗口临时 Git 项目有两棵工作树。当前工作区「季度计划」绑定 v8.7 计划，${pinned ? '已固定且同时在版本目录显示' : '未固定'}。`
        },
        {
          type: '范围',
          description:
            '核对卡片所在分组、当前工作树、定位高亮和 Git 分支。未验跨机、多个项目同名版本或独立项目窗口。'
        }
      ]
    },
    async ({ workbenchPage: page, seededRepoPath }, info) => {
      const ui = await prepareReveal(page, seededRepoPath, pinned)
      const proof = await evidence(page, info)
      try {
        await proof.check(
          '查看当前计划工作区',
          pinned ? '已固定区和版本计划下都能看到季度计划。' : '季度计划只在版本计划下显示。',
          ui.sidebar,
          ui.prepare
        )
        if (point === 'hidden') {
          await proof.check(action, before, ui.sidebar, ui.hidden)
          await proof.check('点击显示当前项', '询问是否调整筛选条件。', ui.dialog, ui.ask)
          await proof.check('保留筛选条件', '工作区保持隐藏，当前项不变。', ui.sidebar, ui.cancel)
          await proof.check('再次点击显示当前项', '仍需确认才能调整筛选。', ui.dialog, ui.ask)
          await proof.check('确认调整并显示', after, ui.sidebar, ui.confirm)
        } else {
          await proof.check(action, before, ui.sidebar, ui.collapse)
          await proof.check('点击显示当前项', after, ui.sidebar, ui.locate)
        }
      } finally {
        await proof.close()
      }
    }
  )
}
