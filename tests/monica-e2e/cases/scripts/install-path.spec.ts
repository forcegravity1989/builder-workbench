import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M003-01',
      title: '工作区误设在安装目录时，改用安全位置并保留远端设置',
      scene: '旧版把工作区和本机新工作树都放在安装目录下，升级后新内容会放在哪里？',
      precondition:
        '将工作区设为安装目录、本机新工作树位置设为其子目录。远端主机也填写安装根路径作为对照。',
      action: '用这份旧设置计算升级后的工作区位置',
      expected: '工作区改用 D 盘的 MonicaSpace 目录，本机不再指定错误位置，主机名和远端设置不变。',
      conditions: ['protect/workspace', 'protect/override'],
      scope: '验证配置修正规则。用模拟盘符隔离本机目录，未运行安装程序，未核对目录联接和磁盘文件。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/repositories/install-dir-project-location.test.ts',
        'project locations outside the install directory',
        'moves a workspace and worktree root out of the install directory'
      )
      return '已有检查通过。工作区变为 D:\\MonicaSpace\\workspaces，本机仅移除错误位置，名称和远端路径未改。'
    }
  )
)
