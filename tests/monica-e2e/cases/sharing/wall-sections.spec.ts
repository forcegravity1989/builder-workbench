import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { prepareWallSections } from '../../support/wall-sections'

projectTest(
  'M199-01 · 在未绑定群的项目墙恢复全部类型，团队和个人项目各回原分区',
  {
    annotation: [
      ...pointNotes('M199', {
        'fallback/sections': ['打开项目墙', '恢复全部类型'],
        'fallback/team': '只看团队项目',
        'fallback/personal': '只看个人项目'
      }),
      { type: '场景', description: '按项目类型筛选，再恢复全部类型，核对每张卡片所属分区。' },
      { type: '环境', description: '双项目' },
      { type: '前提', description: '未绑定群，本机 project-A 是团队项目，project-B 是个人项目。' },
      { type: '范围', description: '只验本机无群分区，未验证群登记、同仓副本及远程主机。' }
    ]
  },
  async ({ workbenchPage, projects }, info) => {
    const wall = await prepareWallSections(workbenchPage, projects)
    const proof = await evidence(workbenchPage, info)
    try {
      await proof.check(
        '打开项目墙',
        '团队项目只有 project-A，个人项目只有 project-B。',
        wall.both,
        wall.open,
        ['M199/fallback/sections']
      )
      await proof.check(
        '只看团队项目',
        '只显示团队项目分区里的 project-A。',
        wall.team,
        () => wall.select('团队'),
        ['M199/fallback/team']
      )
      await proof.check(
        '只看个人项目',
        '只显示个人项目分区里的 project-B。',
        wall.personal,
        () => wall.select('个人'),
        ['M199/fallback/personal']
      )
      await proof.check(
        '恢复全部类型',
        '两张卡片各自回到原来的分区。',
        wall.both,
        () => wall.select('全部类型'),
        ['M199/fallback/sections']
      )
    } finally {
      await proof.close()
    }
  }
)
