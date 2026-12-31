import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest, verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M892935200477090846970413220023-01',
      title: '固定侧聊后 Home 仍居首，批量关闭只选中普通侧聊',
      scene: '保留常用侧聊，清理临时标签。',
      precondition: '同组有 Home 和两个侧聊，另备顺序错乱的宿主布局。',
      action: '固定再取消固定后一个侧聊，重排宿主布局，并检查两种批量关闭的目标',
      expected: 'Home 不可解除固定且排第一，侧聊可修改固定状态，固定后不在批量关闭目标中。',
      conditions: ['pin/order', 'pin/close'],
      scope: '核对渲染端标签状态、宿主快照和关闭目标。菜单点击与工作区切换在桌面复验。'
    },
    async () => {
      test.setTimeout(225000)
      const placement = 'Bot side chat pinning in renderer store & placement'
      await verifyVitestGroup(
        'src/renderer/src/components/bots/bot-side-chat-pin.test.tsx',
        [
          [
            placement,
            'pins and unpins a Bot side chat while keeping Home pinned first across placement reconciliation'
          ],
          [
            placement,
            'protects pinned Bot side chat from closeOtherTabs and closeTabsToRight while targeting unpinned ones'
          ]
        ],
        { timeoutMs: 150000 }
      )
      const snapshot = 'bot-home-snapshot side chat pinning'
      await verifyVitestGroup('src/main/runtime/session-tabs/chat/bot-home-snapshot.test.ts', [
        [snapshot, 'keeps Home pinned while allowing side chats to pin and unpin'],
        [
          snapshot,
          'keeps Home first while preserving pinned side chat flags across placeBotHomeInSnapshot'
        ]
      ])
      return 'Home 拒绝取消固定并保持首位，固定侧聊排在普通侧聊前，两种批量关闭只选中普通侧聊。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M034654022229317623003491610170-01',
      title: '事项区超时可触发重试，刷新失败保留缓存，下一位助手加载中忽略前一位的结果',
      scene: '首页事项读取卡住时恢复工作。',
      precondition: '分别准备本地挂起请求、首次超时的事项区组件和两位助手的独立读取状态。',
      action:
        '核对本地请求超时和组件重试回调。另在读取状态中重试、刷新，并在切到乙后依次让甲、乙返回',
      expected:
        '组件退出加载并触发一次重试回调。读取状态能从失败恢复，刷新超时保留缓存。乙未返回时甲的结果被丢弃，随后读到乙的事项。',
      conditions: ['read/timeout', 'read/cache', 'read/pending'],
      scope:
        '组件使用注入的超时状态，读取状态单独发起重试。未验首页实际点击恢复、旧数据提示、乙先返回后甲才到达或跨机等待。'
    },
    async () => {
      test.setTimeout(260000)
      await verifyVitest(
        'src/renderer/src/runtime/rpc/calls/runtime-rpc-call.test.ts',
        'local runtime RPC timeout',
        'rejects with RuntimeRpcDeadlineError when window.api.runtime.call hangs past timeoutMs'
      )
      await verifyVitestGroup(
        'src/renderer/src/components/bots/items/BotItemsSection.test.tsx',
        [
          [
            'exits skeleton and shows timeout alert with clickable Retry when initial read times out'
          ]
        ],
        { timeoutMs: 120000 }
      )
      const reads = 'bot-host-read-store timeout, retry, SWR cache, and bot-switch race guard'
      await verifyVitestGroup(
        'src/renderer/src/components/bots/bot-host-read-store.timeout-swr.test.ts',
        [
          [reads, 'exits loading into timeout failed state and recovers on retry'],
          [
            reads,
            'keeps SWR cached items visible on reopen and preserves them when background refresh times out'
          ],
          [reads, 'ignores stale late response from a previous bot after switching away']
        ]
      )
      return '本地挂起请求按期超时，事项区退出加载且重试回调触发一次。读取状态重试成功，刷新失败时保留缓存，乙仍在加载时甲的结果未写入，乙返回后只读到乙的事项。'
    }
  )
)
