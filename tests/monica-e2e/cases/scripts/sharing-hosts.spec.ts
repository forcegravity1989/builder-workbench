import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest, verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M207-01',
      title: '从配对桌面停止远端任务，只结束指定运行',
      scene: '助手把两个任务交给同一远端主机，主人要停止其中一个。',
      precondition: '桌面配对到助手所在主机，模拟第三台执行主机，两条运行记录均已就绪。',
      action: '从配对桌面发送停止请求，核对远端收到的编号及两个任务的状态',
      expected: '只有指定任务停止，远端收到相同任务和请求编号，对照任务仍就绪。',
      conditions: ['delegate/stop'],
      scope: '验停止请求转发和状态。未真实启动智能体、跨机停止进程或重试。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/worker/stop/paired-desktop-worker-stop.test.ts',
        "stops, on C, a worker B placed there when the paired desktop's Stop names a request id"
      )
      return '既有检查通过，远端停止请求和回执均指向选中任务，对照任务仍就绪。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M210-01',
      title: '配对主机有同组子项或失联时，保留本机工作区',
      scene: '本地工作区符合清理规则，是否能在远端查全同组子项？',
      precondition: '使用已合并工作树，模拟已关联的子项、确认无子项和无法应答的配对主机。',
      action: '对照远端返回子项和主机失联时的清理决定',
      expected: '有子项和查询不完整时均保留，只有查全的空列表允许清理。',
      conditions: ['children/online', 'children/offline'],
      scope: '只验清理决定，未打开预览、对比第二组或实际断网。'
    },
    async () => {
      const suite = 'workspace cleanup folder-group and paired-host invariants'
      await verifyVitestGroup(
        'src/main/workspaces/cleanup/workspace-cleanup-folder-group-invariants.test.ts',
        [
          [suite, 'holds a removable local folder when a paired child is attached'],
          [
            suite,
            'readPairedFolderChildren uses readyOnly and bounds concurrency without waking idle servers'
          ]
        ]
      )
      return '既有检查通过，已有子项或断连时工作树均保留。查全且无子项时可清理。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M211-01',
      title: '远端 Markdown 保存过程中更换配对，旧写入被拒',
      scene: '在配对主机上读取并保存同一份 Markdown，再次保存时配对发生变化。',
      precondition: '远端文件使用内存副本。第二次保存的能力检查后改变配对版本。',
      action: '读取原文，保存后重读，再核对配对变化后的写入和文件内容',
      expected:
        '第一次保存后读到新正文，第二次读、检查和写入始终指定旧配对版本，写入被拒，正文不变。',
      conditions: ['document/inFlight'],
      scope:
        '仅验远端文件路由和保存中途的配对变化。未读真实磁盘，未验保存前已重新配对时旧标签的行为。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/files/paths/markdown-tab-disk-host.test.ts',
        'pins a remote Markdown save through the last write and refuses a changed pairing'
      )
      return '既有检查通过，第一次保存可读回，第二次写入因配对版本变化被拒，第一次结果保留。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M221-01',
      title: '同一共享编号下，只有团队父目录能作为共享来源',
      scene: '同一项目有团队和个人来源，且项目墙可能归并同仓。',
      precondition: '在配对主机登记带相同共享编号的团队和个人父目录，以普通仓作对照。',
      action: '比较三条登记作为共享父目录来源时返回的项目编号',
      expected: '仅团队父目录返回原共享编号，个人父目录和普通仓均不能作为该来源。',
      conditions: ['visibility/source'],
      scope: '验项目来源规则，未打开实际项目墙或读取另一台电脑。'
    },
    async () => {
      await verifyVitest(
        'src/renderer/src/workbench/workbench-wall-projects.test.ts',
        'buildWallProjects',
        'filters personal runtime sources before merging and keeps local classification independent'
      )
      return '既有检查通过，仅团队父目录被识别为共享父目录来源。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M527852586876898678815984845751-01',
      title: '配对权限降为只读后，助手名册只返回团队名片',
      scene: '客户端仍记着完全访问，宿主当前授权已改为只读。',
      precondition: '一位旧个人助手，一位团队助手带有主人聊天、项目及连接器信息。',
      action: '请求助手清单和跨电脑名册，检查返回内容及是否加载主人详情',
      expected: '两次都只返回团队助手，不含个人姓名、主人聊天、项目、连接器和待办字段。',
      conditions: ['discovery/roster'],
      scope: '验请求时的当前授权和名册字段过滤，未验旧窗口刷新、迟到应答、详情页、搜索或活动。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/bots-roster-paired-clients.test.ts',
        "bots.roster's paired computers",
        'returns only team cards to read-only peers without loading owner details or another host'
      )
      return '既有检查通过，两种名册只返回团队助手，未加载主人名册详情。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M208-07',
      title: '配对主机的接单和发文件许可可以分别开关',
      scene: '同一台配对电脑的两种协作权限能否独立保留？',
      precondition: '配对记录只有一条，接单和发文件均未授权。',
      action: '先开放接单，再开放发文件并关闭接单，最后关闭发文件，每次读取该主机记录',
      expected: '先仅接单获准，再仅发文件获准，最后两个权限均关闭。',
      conditions: ['permissions/independent'],
      scope: '验同一主机的许可写入和列表读回，未打开设置、重启或操作同名主机。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        'agents on a paired server messaging an agent on this computer',
        'lists each paired server with its switch'
      )
      return '既有检查通过，按同一主机读回，两项许可独立保存。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M527852586876898678815984845751-02',
      title: '允许接单后，反向连接只列出未暂停的团队助手',
      scene: '从配对电脑反向查看可接任务的助手。',
      precondition: '接收端有旧版个人助手、两名团队助手和一名已暂停的团队助手。',
      action: '接收端选择始终允许，发送端核对名单，再由接收端停用助手功能',
      expected: '仅两名可接单团队助手出现，停用后发送端名单清空。',
      conditions: ['discovery/reverse'],
      scope: '验模拟配对的反向公布与停用，未核对物理双机、名单截断或侧栏。'
    },
    async () => {
      await verifyVitest(
        'src/main/runtime/rpc/methods/orchestration/federation/paired-server-asks.test.ts',
        'agents on a paired server messaging an agent on this computer',
        'always turns the switch on, delivers every waiting ask, and lists only active team agents'
      )
      return '既有检查通过，反向名单仅含两名可接任务的团队助手，停用后为空。'
    }
  )
)
