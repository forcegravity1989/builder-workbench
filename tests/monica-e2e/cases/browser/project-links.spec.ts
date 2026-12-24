import { evidence } from '../../support/evidence'
import { projectTest as test, projectLinks } from '../../support/project-links'

test(
  'M147-01 · 两个项目的常用链接互不混用',
  {
    annotation: [
      { type: '模块', description: '内置浏览器 / 状态栏常用链接' },
      { type: '改动类型', description: 'Monica 功能扩展' },
      { type: '场景', description: '项目 A 收藏的产品手册不会出现在项目 B，切回来仍然能找到它。' },
      {
        type: '改动依据',
        description:
          'Monica 在状态栏新增了按项目保存的常用链接，切换项目时应读取各自的文件（#681）。'
      },
      { type: '环境', description: '双项目' },
      {
        type: '前提',
        description:
          '同一台电脑上有两个可写的临时 Git 项目，均未添加常用链接。状态栏显示常用链接入口。'
      },
      {
        type: '范围',
        description:
          '核对新增、计数、切换项目及两个项目各自的磁盘文件。未检查入口开关、打开网页、复制、编辑、删除或重启。'
      }
    ]
  },
  async ({ workbenchPage, projects }, info) => {
    const links = await projectLinks(workbenchPage, projects)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check('打开项目 A 的常用链接', '列表为空，计数为 0。', links.panel, () =>
        links.empty('A')
      )
      await proof.check(
        '在项目 A 添加产品手册',
        '列表和项目 A 的文件中只有产品手册。',
        links.panel,
        () => links.add('A')
      )
      await proof.check(
        '切换到项目 B',
        '列表为空，计数为 0，项目 B 没有生成链接文件。',
        links.panel,
        () => links.empty('B')
      )
      await proof.check(
        '在项目 B 添加发布记录',
        '只显示发布记录，项目 A 的产品手册仍保存在原文件中。',
        links.panel,
        () => links.add('B')
      )
      await proof.check(
        '切回项目 A',
        '只显示产品手册，两个项目的文件各自保留原链接。',
        links.panel,
        () => links.revisit('A')
      )
      await proof.check(
        '再次进入项目 B',
        '只显示发布记录，两个项目的文件各自保留原链接。',
        links.panel,
        () => links.revisit('B')
      )
    } finally {
      await proof.close()
    }
  }
)
