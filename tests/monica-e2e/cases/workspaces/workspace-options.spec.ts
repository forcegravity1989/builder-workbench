import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { workspaceOptions } from '../../support/workspace-options'

test(
  'M037-01 · 工作区筛选为空时从顶栏切换分组，再找回原工作区',
  {
    annotation: [
      ...pointNotes('M037', ['header', 'visible']),
      {
        type: '场景',
        description: '按项目分组时列表没有匹配项。从顶栏打开工作区选项，取消分组，再清除筛选。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '临时仓库有主工作树和普通工作树。预置无匹配项目的筛选，模拟上次选中的项目已移出。'
      },
      {
        type: '范围',
        description: '验证空列表入口、分组切换和恢复。未验首次无项目、跨主机、排序与卡片样式切换。'
      }
    ]
  },
  async ({ workbenchPage, seededRepoPath }, info) => {
    const options = await workspaceOptions(workbenchPage, seededRepoPath)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '查看空列表',
        '工作区列表提示未找到工作区，鼠标和焦点移出、无保留提示时，顶栏仍有唯一可见的工作区选项。',
        options.sidebar,
        options.empty
      )
      await proof.check(
        '打开工作区选项',
        '菜单显示分组、排序和筛选条件，当前按项目分组。',
        options.menu,
        options.open
      )
      await proof.check(
        '选择无分组',
        '菜单选中无分组，筛选仍生效，列表仍为空。',
        options.menu,
        options.ungroup
      )
      await proof.check(
        '清除筛选条件',
        '原有两棵工作树重新显示，顶栏只有一个入口，重开菜单仍选中无分组。',
        options.sidebar,
        options.restore
      )
    } finally {
      await proof.close()
    }
  }
)
