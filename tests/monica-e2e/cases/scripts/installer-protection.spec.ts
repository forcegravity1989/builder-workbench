import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

const file = 'src/main/updater/install-user-content-preserve.test.ts'

test(
  ...ruleCase(
    {
      id: 'M001-01',
      title: '静默安装可进入空目录，遇到已有项目则停止',
      scene: '指定目录已有 Git 项目，甚至残留安装位置登记。',
      precondition:
        'Windows 已有 NSIS 编译器，必要时通过 MAKENSIS 指定。使用临时项目和随机测试登记。',
      action: '在空目录、项目目录和仅有位置登记的同一项目运行安装目录检查',
      expected: '空目录能进入安装阶段，两次项目检查都中止，未添加文件，项目的 HEAD 内容不变。',
      conditions: ['guard/silent'],
      scope: '执行安装器的静默目录保护。未安装正式包，也未验证残留登记下的交互向导。'
    },
    async () => {
      await verifyVitest(
        file,
        'M001/guard rejects a silent install over a project even with a stale InstallLocation'
      )
      return '已有检查通过。空目录到达安装段，项目目录有无位置登记均返回 2，原目录仍只有 .git，HEAD 未改。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M002-01',
      title: '升级恢复遇到重名时保留双方和恢复说明，安装根有 Git 标记时中止',
      scene: '升级时旧目录的项目需要暂存，恢复时原位置又出现同名目录。',
      precondition:
        'Windows 已有 NSIS 编译器和打包依赖，使用旧安装登记、普通目录、深层工作树标记和无关备份。',
      action: '执行暂存和恢复，比较模拟中断、正常恢复、重名冲突和安装根出现 .git 的结果',
      expected:
        '中断后原路径仍有仓库标记，普通恢复能找回原仓，重名保留新目录和旧仓备份，说明指向原路径。根含 .git 时中止，深层标记仍在。',
      conditions: ['keep/collision', 'keep/root', 'keep/failure'],
      scope: '复用 NSIS 临时目录和登记探针。未运行完整升级或核实多个真实仓库的提交。'
    },
    async () => {
      await verifyVitest(
        file,
        'protects the registered old installation and restores only this upgrade’s moves'
      )
      return '已有检查通过。模拟安装中断返回 2，原路径保留 .git。正常恢复返回 0，重名和根含 .git 都返回 2。重名新目录为空，原仓标记及恢复文件留在独立备份，无关旧备份未变。'
    }
  )
)
