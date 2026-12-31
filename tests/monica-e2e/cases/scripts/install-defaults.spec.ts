import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

const file = 'src/main/runtime/repositories/install-dir-project-location.test.ts'

test(
  ...ruleCase(
    {
      id: 'M003-02',
      title: '首次选择工作区时优先用 D 盘，缺盘或位置冲突时避开安装目录',
      scene: '首次打开工作台，还没有指定工作区。',
      precondition: '模拟有 D 盘、无 D 盘和用户目录候选与安装位置重合三种情况。',
      action: '计算首次工作区并对照各自的根目录',
      expected: '依次选 D 盘、用户目录、用户文档下的 MonicaSpace/workspaces。',
      conditions: ['workspace/drive', 'workspace/home', 'workspace/documents'],
      scope: '复用默认位置计算检查。未挂载磁盘，未启动首装向导。'
    },
    async () => {
      await verifyVitest(
        file,
        'project locations outside the install directory',
        'suggests new projects beside the replacement workspace'
      )
      return '已有检查通过。有 D 盘选 D 盘，缺盘选用户目录，缺盘且用户目录候选冲突时选 Documents。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M003-03',
      title: '工作区经联接指入安装目录时改选位置，联接失效时保留旧值',
      scene: '工作区看似在安装目录外，实际经 Windows 目录联接指向程序文件。',
      precondition: 'Windows 临时目录内准备安装别名、指向资源目录的联接和失效联接。',
      action: '检查尚未创建的下级目录和断开的联接，再读取工作区修正结果',
      expected:
        '指入安装区的项目位置被排除，工作区触发修正。失效联接也不可推荐，但不触发重写。普通目录可用。',
      conditions: ['protect/junction', 'protect/broken'],
      scope: '要求 Windows 实际创建联接。未检查打包应用写盘和重启。'
    },
    async () => {
      await verifyVitest(
        file,
        'avoids junctions into the installation even for missing descendants'
      )
      return '已有检查通过。普通目录可用，指向安装目录的联接及下级不可用，修正只在可解析的冲突路径触发。'
    }
  )
)
