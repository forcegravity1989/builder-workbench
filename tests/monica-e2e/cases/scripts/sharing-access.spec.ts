import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M091-03',
      title: '成员在线降为只读后，管理操作与待办处理都被宿主拒绝',
      scene: '同一位成员沿用原连接，尝试清理聊天、改账号、授权、升级工具或答复待办。',
      precondition:
        '临时回环连接和内存数据库，成员先能连接，随后由宿主降权。审批和问题使用合成编号。',
      action: '提交管理、同意审批和回答问题请求，核对宿主拒绝原因、审计与业务处理次数',
      expected: '各请求均返回只读拒绝，成员和方法对应的审计为拒绝，没有请求进入业务处理。',
      conditions: ['admin/chat', 'admin/account', 'admin/access', 'admin/cli'],
      related: { M092: ['pending/denied'] },
      scope: '验在线降权后的宿主拦截，未打开窗口、读真实待办或变更真实账号。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/server/runtime-rpc-offer-creator-revocation.test.ts',
        'revoking a paired client',
        'allows only the owner to list safe metadata and revoke a client and the links it minted'
      )
      return '既有检查通过，管理和待办请求均被宿主拦截，审计指向已降权成员，业务处理次数为零。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M091-04',
      title: '只读成员不能启动会话、恢复终端、执行自动化或查跨项目历史',
      scene: '访客沿用已有连接尝试执行操作或搜索整机历史。',
      precondition: '对同一组宿主方法分别使用只读和完全访问身份。',
      action: '对照会话创建、终端新建与恢复、立即运行、历史检索和排队编辑的权限结果',
      expected: '所有目标方法对只读成员拒绝，对完全访问者放行。',
      conditions: [
        'enforce/session',
        'enforce/terminal',
        'enforce/resume',
        'enforce/automation',
        'enforce/history',
        'enforce/queue'
      ],
      scope:
        '对照只读和完全访问的执行权限，以及只读时仍可查询的会话历史、自动化列表。未查实际窗口和主机操作。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/server/runtime-rpc-team-read-policy.test.ts',
        'team-read RPC policy',
        'blocks host execution and machine-wide history independently of the payload'
      )
      return '既有检查通过，两种身份对这组执行、队列和整机历史请求的判定符合预期。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M092-02',
      title: '只读发送失败后提示原因并交回消息原文',
      scene: '原会话降为只读后，发送中的草稿能否保留？',
      precondition: '结构化聊天发送收到宿主只读拒绝，调用者未自行保留输入。',
      action: '发送一条可辨认的草稿并检查失败通知和退回的正文',
      expected: '仅请求一次，返回只读提示，将同一消息的完整文本交回原会话。',
      conditions: ['send/returned'],
      scope: '检查模拟拒绝后的发送分支，未打开编辑器，未查宿主聊天记录。'
    },
    async () => {
      await verifyVitest(
        'src/renderer/src/components/native-chat/session/structured/delivery/structured-agent-session-message-sender.test.ts',
        'structured agent session message sender',
        'reports a read-only refusal and preserves the original input (caller keeps text: undefined)'
      )
      return '既有检查通过，发送分支只请求一次，保留只读提示并交回原草稿。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M092-03',
      title: '只读成员尝试发送全部排队消息后收到提示，队列顺序保留',
      scene: '访客从配对会话操作原队列。',
      precondition: '使用同一队列快照，模拟只读宿主拒绝全部发送。',
      action: '在配对视图发送全部排队消息，核对拒绝提示和队列编号',
      expected: '只发起一次，操作失败后提示只读并退出发送状态，卡片编号和顺序不变。',
      conditions: ['pending/cards'],
      scope: '验排队消息批量发送的页面逻辑，未验编辑后提交、宿主队列或窗口绘制。'
    },
    async () => {
      await verifyVitest(
        'src/renderer/src/components/native-chat/queue/use-structured-agent-session-queued-messages.test.tsx',
        'sends one full ordered snapshot, preserves cards on a lost reply and retries with the same ID'
      )
      return '既有检查通过，只读失败有一次提示，队列卡片仍按原顺序排列。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M092-04',
      title: '后台刷新被只读主机拒绝，原工作树仍在且不弹全局说明',
      scene: '同一远端工作树在后台刷新时收到两种权限拒绝。',
      precondition: '列表已有远端工作树，模拟只读拒绝和移动端访问范围受限。',
      action: '触发远端工作树刷新，对照保留的条目和全局通知调用',
      expected: '只读拒绝保留原条目且不弹全局说明，移动端限制仍触发相应通知。',
      conditions: ['silent'],
      scope: '验刷新队列、状态和通知调用，未验真实网络拒绝、界面绘制或文件阅读。'
    },
    async () => {
      await verifyVitest(
        'src/renderer/src/store/slices/worktrees/listing/worktree-change-refresh-freshness.test.ts',
        'watcher refresh never joins a pre-change detected worktree lease',
        'bypasses an in-flight pre-change lease on worktrees:changed for both add and remove'
      )
      return '既有检查通过，两次刷新均保留原条目，只有移动端访问限制触发全局通知。'
    }
  )
)
