import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { navigationLayout } from '../../support/sidebar-layout'
import { prepareReveal, revealTest as test } from '../../support/reveal-current'

const scenarios = [
  {
    title: 'M040-01 · 点击「显示当前项」，折叠的版本目录展开并高亮当前计划工作区',
    point: 'version',
    action: '收起计划会话、版本、项目和整个版本区',
    before: '工作区卡片消失，当前工作树未切换。',
    after: '各层自动展开，版本下的季度计划进入视口并高亮。'
  },
  {
    title: 'M040-02 · 点击「显示当前项」，已固定区展开并高亮计划工作区，版本仍折叠',
    point: 'pinned',
    action: '收起版本和已固定区',
    before: '两处都不再显示当前卡片。',
    after: '已固定区展开并高亮季度计划，版本保持折叠。'
  },
  {
    title: 'M040-03 · 点击「显示当前项」，取消后目录仍隐藏，确认后展开并高亮计划工作区',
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
        ...pointNotes(
          'M040',
          point === 'hidden'
            ? {
                'hidden/cancel': ['点击显示当前项', '保留筛选条件'],
                'hidden/confirm': ['再次点击显示当前项', '确认调整并显示']
              }
            : [point]
        ),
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
          await proof.check('点击显示当前项', '询问是否调整筛选条件。', ui.dialog, ui.ask, [
            'M040/hidden/cancel'
          ])
          await proof.check('保留筛选条件', '工作区保持隐藏，当前项不变。', ui.sidebar, ui.cancel, [
            'M040/hidden/cancel'
          ])
          await proof.check('再次点击显示当前项', '仍需确认才能调整筛选。', ui.dialog, ui.ask, [
            'M040/hidden/confirm'
          ])
          await proof.check('确认调整并显示', after, ui.sidebar, ui.confirm, [
            'M040/hidden/confirm'
          ])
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

test(
  'M040-04 · 关闭应用栏后点击列表底部的「显示当前项」，同一计划工作区再次高亮',
  {
    annotation: [
      ...pointNotes('M040', {
        'entry/rail': ['核对独立栏按钮', '从独立栏定位'],
        'entry/closed': '收起工作区列表',
        'entry/footer': ['展开列表并关闭应用栏', '从底部定位']
      }),
      { type: '场景', description: '两种布局下分别收起版本目录，用显示当前项找回原计划工作区。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '主窗口应用栏开启，临时项目的季度计划未固定，绑定 v8.7。' },
      { type: '范围', description: '只查主窗口定位按钮位置和定位结果，未验独立窗口或主机范围。' }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const nav = await navigationLayout(page)
    const ui = await prepareReveal(page, seededRepoPath, false)
    const proof = await evidence(page, info)
    try {
      await proof.check('查看计划绑定', '版本下可见当前计划工作区。', ui.sidebar, ui.prepare)
      await proof.check('核对独立栏按钮', '唯一的定位按钮位于左侧独立栏。', nav.rail, nav.left, [
        'M040/entry/rail'
      ])
      await proof.check('折叠当前计划所在各层', '当前工作区卡片隐藏。', ui.sidebar, ui.collapse)
      await proof.check('从独立栏定位', '展开并高亮季度计划。', ui.sidebar, ui.locate, [
        'M040/entry/rail'
      ])
      await proof.check('收起工作区列表', '左侧独立栏仍在，定位按钮隐藏。', nav.rail, nav.close, [
        'M040/entry/closed'
      ])
      await proof.check(
        '展开列表并关闭应用栏',
        '定位按钮在列表底部导航右侧。',
        nav.footer,
        nav.bottom,
        ['M040/entry/footer']
      )
      await proof.check(
        '再次折叠当前计划所在各层',
        '当前工作区卡片再次隐藏。',
        ui.sidebar,
        ui.collapse
      )
      await proof.check('从底部定位', '展开并高亮同一个季度计划。', ui.sidebar, ui.locate, [
        'M040/entry/footer'
      ])
    } finally {
      await proof.close()
    }
  }
)
