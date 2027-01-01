import { expect, test } from '@playwright/test'
import type { Repo } from '../../../../src/shared/repository/repo-types'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M200-01',
      title: '切换团队时，同仓同编号的另一台主机不会混入所选群',
      scene: '甲群和乙群各有一个同仓副本，登记的项目编号也相同。',
      precondition: '两份团队项目分属不同配对主机，两个群各自只登记其中一份。',
      action: '依次读取两个群的工作区项目来源，核对主机和仓库编号',
      expected: '每个群只得到自己的主机和仓库组合，未登记的另一份不出现。',
      conditions: ['filter/excluded'],
      scope: '核对群登记匹配结果，未打开工作区、切换主机筛选或检查版本入口。'
    },
    async () => {
      const { matchTeamProjectSources } =
        await import('../../../../src/renderer/src/workbench/team-project-sources')
      const repos = ['alpha', 'beta'].map((host): Repo => ({
        id: 'same',
        path: '/app',
        displayName: 'app',
        badgeColor: '#000',
        addedAt: 0,
        executionHostId: `runtime:${host}`,
        projectVisibility: 'team',
        gitRemoteIdentity: {
          canonicalKey: 'github.com/acme/app',
          remoteName: 'origin',
          remoteUrl: 'https://github.com/acme/app.git'
        }
      }))
      const results = ['alpha', 'beta'].map((host) =>
        [
          ...matchTeamProjectSources(
            {
              binding: { groupId: host, spaceId: host, name: host },
              currentMemberId: 'owner',
              environmentIdsByMember: { peer: [host] },
              directory: {
                hosts: [],
                projects: [
                  {
                    repo_id: 'github.com/acme/app',
                    source: { member_id: 'peer', local_repo_id: 'same' }
                  }
                ]
              },
              failed: false
            },
            repos
          )
        ].map((key) => JSON.parse(key))
      )
      expect(results).toEqual([[['runtime:alpha', 'same']], [['runtime:beta', 'same']]])
      return `两群各自匹配到的主机与项目为 ${JSON.stringify(results)}。`
    }
  )
)
