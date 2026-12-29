import { appearance, appearanceTest as test, ivory } from '../../support/ivory'
import { pointNotes } from '../../support/point-notes'

test(
  'M014-01 · 选择浅色主题「象牙」，重启后仍选中「象牙」',
  {
    annotation: [
      ...pointNotes('M014', ['ivory']),
      {
        type: '场景',
        description: '在外观设置中切到浅色，选择 Claude Warm（象牙），退出并重新启动。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '隔离配置，允许加载随应用分发的主题，浅色主题初始使用默认配色。'
      },
      {
        type: '范围',
        description: '核对浅色界面选择、背景色设置值和重启恢复，未检查终端、编辑器配色和安装包。'
      }
    ]
  },
  async ({ shell }, info) => {
    const before = await appearance(shell.page, info)
    try {
      await before.proof.check(
        '设置外观为浅色',
        '浅色已选中，背景色设置值为默认暖白色。',
        before.modes,
        async () => {
          await before.open()
          await before.radio('light').click()
          return before.inspect('light')
        }
      )
      await before.proof.check(
        '选择浅色主题中的象牙',
        '显示 Claude Warm（象牙），背景色设置值变为 #FBFAF6。',
        before.lightSlot,
        async () => {
          await before.lightSlot.click()
          await shell.page
            .getByRole('option', { name: ivory, exact: true })
            .click({ timeout: 15000 })
          return before.inspect('light', true)
        }
      )
    } finally {
      await before.proof.close()
    }

    const after = await appearance(await shell.restart(), info)
    try {
      await after.proof.check(
        '重启后查看浅色主题',
        '仍选中象牙，背景色设置值为 #FBFAF6。',
        after.lightSlot,
        async () => {
          await after.open()
          return after.inspect('light', true)
        }
      )
    } finally {
      await after.proof.close()
    }
  }
)

test(
  'M014-02 · 切换到深色后重启仍为深色，切回浅色后恢复原底色',
  {
    annotation: [
      ...pointNotes('M014', ['dark']),
      { type: '场景', description: '在设置的外观页从浅色切到深色，重启后再选浅色。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '隔离配置，两次启动共用同一份用户设置，深浅色均使用默认配色。' },
      {
        type: '范围',
        description:
          '核对主窗口主题开关、主题颜色设置值，未检查业务卡片渲染、终端、计划、验收和浮层。'
      }
    ]
  },
  async ({ shell }, info) => {
    const before = await appearance(shell.page, info)
    try {
      await before.proof.check(
        '在外观设置选择浅色',
        '浅色已选中，背景色设置值为 #FAF9F5。',
        before.modes,
        async () => {
          await before.open()
          await before.radio('light').click()
          return before.inspect('light')
        }
      )
      await before.proof.check(
        '切换到深色',
        '深色已选中，Monica 底色和界面背景的设置值均为 #0A0A0A。',
        before.modes,
        async () => {
          await before.radio('dark').click()
          return before.inspect('dark')
        }
      )
    } finally {
      await before.proof.close()
    }

    const after = await appearance(await shell.restart(), info)
    try {
      await after.proof.check(
        '重启后查看外观',
        '保持深色，背景色设置值为 #0A0A0A。',
        after.modes,
        async () => {
          await after.open()
          return after.inspect('dark')
        }
      )
      await after.proof.check(
        '切回浅色',
        '浅色已选中，背景色设置值恢复为 #FAF9F5。',
        after.modes,
        async () => {
          await after.radio('light').click()
          return after.inspect('light')
        }
      )
    } finally {
      await after.proof.close()
    }
  }
)
