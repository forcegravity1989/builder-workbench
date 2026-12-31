import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M125-01',
      title: '新聊天只获得适用的主机工具，助手还要单独获得授权',
      scene: '同一台电脑有两个项目，普通聊天能用的工具是否也自动给助手？',
      precondition: '临时工具清单里 Notion 不限项目，Postgres 仅给项目一。助手另有自己的 Notion。',
      action: '比较两项目的聊天启动清单，再核对同一助手授权前后的启动清单',
      expected:
        '两项目都有 Notion，只有项目一有 Postgres。未授权助手只有自有工具，授权后新增适用服务，不得到项目一的专用工具。',
      conditions: ['chat/all', 'chat/scoped', 'bot/off'],
      scope: '只看启动清单。未发起模型调用，不证明实际调用、另一助手隔离或设置界面可用。'
    },
    async () => {
      await verifyVitest(
        'src/main/mcp-servers/session-mcp-launch.test.ts',
        'the MCP servers a chat launches with',
        'gives each session the servers on for its agent and workspace, and a bot its own first'
      )
      return '已有检查通过，两个项目都获得 Notion，只有项目一获得 Postgres。助手未授权时仅有自有 Notion，授权后增加 Linear、Sentry。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M125-02',
      title: '撤销助手的主机工具权限后，旧记录不能在下次启动时恢复授权',
      scene: '助手正在准备启动，用户此时关闭主机工具。',
      precondition: '临时助手已有主机工具权限，保留撤销前读出的助手信息与启动配置。',
      action: '关闭权限，再用旧配置和旧助手信息准备启动，读回主机工具授权',
      expected: '原有授权立即失效，两种旧记录都不能恢复主机工具访问。',
      conditions: ['bot/revoke'],
      scope: '核对撤销和启动准备阶段的授权记录。未实际启动模型或调用工具。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/bots-tools-host-mcp.test.ts',
        'bots.tools.setHostMcpServers',
        'never restores a revoked host MCP relay grant from a stale bot snapshot or pre-revocation home'
      )
      return '已有检查通过，关闭后原授权移除，使用两种旧记录准备启动均未重新获得主机工具。'
    }
  )
)
