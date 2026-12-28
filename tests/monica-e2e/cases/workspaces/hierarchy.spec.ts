import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { hierarchy } from '../../support/hierarchy'

test(
  'M205-01 · 开启「强调」并重新按项目分组，项目名变大，工作区向右缩进',
  {
    annotation: [
      ...pointNotes('M205', {
        'hierarchy/project': ['查看默认项目列表', '关闭设置查看项目', '回到侧栏查看原项目'],
        'hierarchy/ungrouped': ['在默认样式下取消分组', '从工作区选项取消分组', '重新按项目分组'],
        'preference/switch': [
          '在外观中选择强调',
          '关闭设置查看项目',
          '重开外观并改回默认',
          '回到侧栏查看原项目'
        ]
      }),
      {
        type: '场景',
        description:
          '对照同一项目两张工作树卡片的字号和位置，开启强调后取消分组，再按项目分组并恢复默认。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '桌面主窗口的临时项目有主工作树和普通工作树，按项目分组，使用默认卡片和新配置。'
      },
      {
        type: '范围',
        description:
          '核对单项目下两棵工作树的即时显示、设置读回和取消分组。未测重启、升级、项目群组、嵌套、固定区、版本区及其他卡片样式。'
      }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const view = await hierarchy(page, seededRepoPath)
    const proof = await evidence(page, info)
    try {
      await proof.check(
        '查看默认项目列表',
        '项目标题为 13px，工作区标题为 13px，两张卡片的左内边距均为 10px。',
        view.sidebar,
        () => view.inspect(true, false),
        ['M205/hierarchy/project']
      )
      await proof.check(
        '在默认样式下取消分组',
        '不显示项目名，单独记录无分组时两个工作区标题的字号和位置。',
        view.sidebar,
        async () => {
          await view.group(false)
          return view.inspect(false, false)
        },
        ['M205/hierarchy/ungrouped']
      )
      await proof.check(
        '恢复默认项目分组',
        '项目名和两张卡片恢复分组时的原始位置及字号。',
        view.sidebar,
        async () => {
          await view.group(true)
          return view.inspect(true, false)
        }
      )
      await proof.check(
        '在外观中选择强调',
        '初始选中默认，点击强调后选项和保存值一致。',
        view.style,
        () => view.preferences(true),
        ['M205/preference/switch']
      )
      await proof.check(
        '关闭设置查看项目',
        '项目名为 14px 半粗体，两个工作区标题为 12px，两张卡片的左内边距均为 19px。',
        view.sidebar,
        async () => {
          await view.close()
          return view.inspect(true, true)
        },
        ['M205/hierarchy/project', 'M205/preference/switch']
      )
      await proof.check(
        '从工作区选项取消分组',
        '项目名隐藏，工作区标题与默认样式下的无分组记录一致，偏好仍为强调。',
        view.sidebar,
        async () => {
          await view.group(false)
          return view.inspect(false, true)
        },
        ['M205/hierarchy/ungrouped']
      )
      await proof.check(
        '重新按项目分组',
        '项目层级重新显示，项目名为 14px 半粗体，工作区标题为 12px，卡片左内边距为 19px。',
        view.sidebar,
        async () => {
          await view.group(true)
          return view.inspect(true, true)
        },
        ['M205/hierarchy/ungrouped']
      )
      await proof.check(
        '重开外观并改回默认',
        '打开时仍为强调，改回默认后选项和保存值一致。',
        view.style,
        () => view.preferences(false),
        ['M205/preference/switch']
      )
      await proof.check(
        '回到侧栏查看原项目',
        '项目和两棵工作树恢复原字号和缩进，卡片样式一致。',
        view.sidebar,
        async () => {
          await view.close()
          return view.inspect(true, false)
        },
        ['M205/hierarchy/project', 'M205/preference/switch']
      )
    } finally {
      await proof.close()
    }
  }
)
