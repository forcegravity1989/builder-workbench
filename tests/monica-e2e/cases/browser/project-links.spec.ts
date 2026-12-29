import { pointNotes } from '../../support/point-notes'
import { evidence } from '../../support/evidence'
import { projectTest as test, projectLinks, savedProjectLinks } from '../../support/project-links'

test(
  'M147-01 · 分别添加常用链接，切换项目后只看到各自的自定义项',
  {
    annotation: [
      ...pointNotes('M147', ['projectLinks']),
      { type: '场景', description: '项目 A 收藏的产品手册不会出现在项目 B，切回来仍然能找到它。' },
      { type: '环境', description: '双项目' },
      {
        type: '前提',
        description:
          '同一台电脑上有两个可写的临时 Git 项目，均未登录 W3、未添加自定义链接。状态栏显示常用链接入口。'
      },
      {
        type: '范围',
        description:
          '核对新增、计数、切换项目及应用数据中两个项目各自的记录。未检查入口开关、打开网页、复制、编辑、删除或重启。'
      }
    ]
  },
  async ({ workbenchPage, projects, electronApp }, info) => {
    const links = await projectLinks(workbenchPage, projects, await savedProjectLinks(electronApp))
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '打开项目 A 的常用链接',
        '仅有 W3 登录和会议空间，计数为 2。',
        links.panel,
        () => links.defaults('A')
      )
      await proof.check(
        '在项目 A 添加产品手册',
        '列表和应用数据均含两条默认链接及产品手册。',
        links.panel,
        () => links.add('A')
      )
      await proof.check(
        '切换到项目 B',
        '仅有两条默认链接，项目 B 工作树没有生成链接文件。',
        links.panel,
        () => links.defaults('B')
      )
      await proof.check(
        '在项目 B 添加发布记录',
        '仅新增发布记录，应用数据中项目 A 仍保留产品手册。',
        links.panel,
        () => links.add('B')
      )
      await proof.check(
        '切回项目 A',
        '自定义项只显示产品手册，应用数据中两项目各自保留原链接。',
        links.panel,
        () => links.revisit('A')
      )
      await proof.check(
        '再次进入项目 B',
        '自定义项只显示发布记录，应用数据中两项目各自保留原链接。',
        links.panel,
        () => links.revisit('B')
      )
    } finally {
      await proof.close()
    }
  }
)
