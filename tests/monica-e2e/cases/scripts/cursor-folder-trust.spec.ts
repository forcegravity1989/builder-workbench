import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M974121633413132042790783223634-01',
      title: '预信任只为适用版本的 Cursor 聊天增加信任参数',
      scene: '用户在本机项目启动 Cursor 聊天，分别选择预先信任和由智能体询问。',
      precondition: '用已有启动参数样本对照日期版、版本未知和统一版 2.x。',
      action: '切换文件夹信任开关和项目决定，对照三种版本的完整聊天参数',
      expected:
        '只有预信任生效的日期版及未知版本带 --trust。全局关闭、项目要求询问和统一版均不带，其他启动参数不变。',
      conditions: [
        'launch/dated',
        'launch/unknown',
        'launch/disabled',
        'launch/ask',
        'launch/unified'
      ],
      scope:
        '核对 Cursor 聊天启动参数生成逻辑，项目选择和版本作为输入。未实际启动进程、授权目录或向模型发消息。'
    },
    async () => {
      await verifyVitestGroup('src/main/cursor/cursor-acp-workspace-trust.test.ts', [
        ['passes --trust when pre-trust is allowed (version undefined)'],
        ['passes --trust when pre-trust is allowed (version 2026.12.14-abc1234)'],
        ['omits --trust on unified 2.x Cursor builds'],
        ['omits --trust when Agent Folder Trust is off'],
        ['omits --trust when the repo chose agent-asks']
      ])
      return '日期版和未知版本在预信任时带 --trust，其余三组不带。五组均保留 --disable-auto-update 和 acp。'
    }
  )
)
