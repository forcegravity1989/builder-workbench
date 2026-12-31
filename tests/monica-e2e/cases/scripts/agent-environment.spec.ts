import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M195-01',
      title: 'Windows 变量改变后，新终端和聊天使用新值，删除后不再沿用',
      scene: 'Monica 未退出，用户先改一个变量并新增另一个，再删除原变量。',
      precondition: '模拟 Windows 保存的系统和个人变量，保留一份旧启动环境。',
      action: '为终端和聊天各准备三次启动环境，对照修改前、修改后和删除后的内容',
      expected:
        '两类启动环境都采用新值。删除后，即使父进程有旧值，也不会带回。先前准备的环境不变。',
      conditions: ['env/launch'],
      scope: '检查两个启动入口使用的变量和移除列表。未写系统注册表，未启动实际进程。'
    },
    async () => {
      await verifyVitest(
        'src/main/pty/environment/windows-persisted-environment.test.ts',
        'expands machine values before applying user overrides and profile variables'
      )
      return '已有检查中两类环境均读到更新值和新增项。删除后只保留新增项和系统项，终端待移除列表含原变量。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M288632228371721700436724018731-01',
      title: '助手发布到自建服务后可以更新原链接，撤回后无法再读取',
      scene: '发布方准备一份无敏感信息的助手说明，在同一设备更新后撤回。',
      precondition: '在本机启动临时分享服务，测试账号没有 Orca 登录，使用一份临时助手副本。',
      action: '准备并发布助手，读取分享，原址更新后对照两版，最后撤回并重读',
      expected: '发布地址能识别为这份分享，更新保留地址，旧版不再可读。撤回后不能再取得当前版。',
      conditions: ['publish/link', 'receive/review', 'manage/lifecycle'],
      scope:
        '核对服务端与审核资料的实际读回。未操作发布确认框、安装独立副本、跨设备管理或处理旧 Orca 链接。'
    },
    async () => {
      await verifyVitest(
        'src/main/bots/sharing/bot-share-service.test.ts',
        'publishes a reviewed bot to bw-share and reads the pinned archive without Orca auth'
      )
      return '既有服务检查通过。发布后可读取审核资料，更新后同址可用且旧版失效，撤回后当前版也无法读取。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M169-01',
      title: '配对电脑可以给原群增员，只有群所在电脑能删群',
      scene: '群里已有一个本机助手和一个远端助手。',
      precondition: '临时群已创建，用配对电脑和本机两种身份发起操作。',
      action: '从配对电脑尝试删群并增员，再从群所在电脑删除同一群',
      expected: '配对电脑被拒绝删群，但可在原群加入第二名远端成员。群所在电脑可以删除原群。',
      conditions: ['manage/delete'],
      scope: '验证群操作的权限和原群编号，未打开两台真实电脑或读取聊天历史。'
    },
    async () => {
      await verifyVitest(
        'src/main/bots/bot-group-cross-host.test.ts',
        'cross-host bot groups in-place update and owner-only delete',
        'allows paired-device callers to update remoteBots in-place but restricts delete to owner desktop'
      )
      return '已有检查确认配对端删除被拒，增员后的群编号未变且有两名远端成员，最后本机删除成功。'
    }
  )
)
