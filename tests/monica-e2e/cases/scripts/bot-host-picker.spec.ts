import { expect, test } from '@playwright/test'
import {
  botSidebarHostOptions,
  filterBotSidebarEntriesByHost,
  shouldShowBotHostFilter
} from '../../../../src/shared/bots/bot-sidebar-host-filter'
import type { ExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import type { ExecutionHostRegistryEntry } from '../../../../src/shared/execution-host/execution-host-registry-entry'
import {
  annotateManagedOrcadExecutionHosts,
  expandEquivalentExecutionHostIds,
  pickerExecutionHosts
} from '../../../../src/shared/execution-host/managed-orcad-execution-host'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M123-05',
      title: '按电脑筛助手时，共享给我的助手一直保留，同一台电脑的两个地址只算一次',
      scene: '一台配对主机同时有 SSH 地址和托管服务，另有同事单独分享的助手。',
      precondition: '两条地址各有助手或群。共享助手单独标记，再加入本机助手作对照。',
      action: '核对可筛选的主机，再只选本机、只选配对主机和恢复全部',
      expected:
        '共享助手不增加主机数且始终保留。两个地址合为一台，选择它时同时保留两条地址的记录。',
      conditions: ['hosts/alias', 'hosts/shared'],
      scope: '核对主机合并、筛选项和侧栏名单规则。共享身份作为输入，未连接真实设备或检查菜单绘制。'
    },
    async () => {
      const hosts = new Map<ExecutionHostId, ExecutionHostRegistryEntry>()
      function add(id: ExecutionHostId, kind: ExecutionHostRegistryEntry['kind']) {
        hosts.set(id, {
          id,
          kind,
          label: id,
          detail: '',
          health: kind === 'local' ? 'local' : 'available'
        })
      }
      add('local', 'local')
      add('ssh:build', 'ssh')
      add('runtime:server', 'runtime')
      add('runtime:shared', 'runtime')
      annotateManagedOrcadExecutionHosts({
        hosts,
        runtimeEnvironments: [
          { id: 'server', orcadDeployment: { kind: 'ssh', sshTargetId: 'build' } }
        ]
      })
      const catalog = [...hosts.values()]
      const isShared = (id: ExecutionHostId) => id === 'runtime:shared'
      const bot = (id: string, hostId: ExecutionHostId) => ({
        kind: 'bot' as const,
        id,
        bot: { hostId }
      })
      const remote = [
        bot('构建', 'runtime:server'),
        { kind: 'group' as const, id: '值班群', group: { hostId: 'ssh:build' as const } },
        bot('同事分享', 'runtime:shared')
      ]
      const entries = [...remote, bot('本机助手', 'local')]
      const options = (rows: typeof entries) =>
        pickerExecutionHosts(botSidebarHostOptions(catalog, rows, isShared)).map((host) => host.id)
      const single = options(remote)
      expect(single).toEqual(['runtime:server'])
      expect(shouldShowBotHostFilter(single.length, null)).toBe(false)
      const all = options(entries)
      expect(all).toEqual(['local', 'runtime:server'])
      expect(shouldShowBotHostFilter(all.length, null)).toBe(true)
      const select = (id: ExecutionHostId | null) =>
        filterBotSidebarEntriesByHost(
          entries,
          id ? expandEquivalentExecutionHostIds(catalog, [id]) : null,
          isShared
        ).map((row) => row.id)
      const local = select('local')
      const paired = select('runtime:server')
      expect(local).toEqual(['同事分享', '本机助手'])
      expect(paired).toEqual(['构建', '值班群', '同事分享'])
      expect(select(null)).toEqual(['构建', '值班群', '同事分享', '本机助手'])
      return `加入本机前后分别有 ${single.length}、${all.length} 台。只选本机得到${local.join('、')}，只选配对主机得到${paired.join('、')}。恢复全部后共有四项。`
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M129-02',
      title: '按授权方选未分配的旧自动化，只列出该授权方的任务',
      scene: '两个授权方都有同名主机和未分配的旧自动化，任务编号也相同。',
      precondition: '两组任务和另外 51 台主机，使用未分配任务和普通任务的不同归属记录。',
      action: '搜索同名主机，分别选中两组的未分配旧任务和普通主机，清空搜索后核对筛选结果',
      expected: '每次仅选中指定授权方的对应条目，筛选后的任务归属与选择一致。',
      conditions: ['host/legacy'],
      scope: '复用分组、选中项和任务过滤检查。未操作搜索框或检查清空后的界面展开状态。'
    },
    async () => {
      await verifyVitest(
        'src/renderer/src/components/automations/listing/automation-host-filter-groups.test.ts',
        'buildAutomationHostFilterGroups',
        '搜索后清空，两个授权方的同名主机和未分配旧任务各自只筛出本方记录'
      )
      return '原检查通过，两组同名主机和未分配任务的四次选择均只留下对应记录。'
    }
  )
)
