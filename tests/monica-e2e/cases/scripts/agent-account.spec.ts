import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

const file = 'src/main/antigravity/native-windows-credentials.test.ts'
const suite = 'Windows Antigravity credential target compatibility'

test(
  ...ruleCase(
    {
      id: 'M170-01',
      title: '按登录标记选择账户，切换期间记录被刷新时拒绝覆盖',
      scene: '旧版登录仍在，升级后可能同时保留新版登录。',
      precondition: '模拟 Windows 凭据库。先只保留旧版，再准备带统一登录标记的两版记录。',
      action: '核对旧版切换遇外部刷新时的结果，再从两版并存的账户切回旧版',
      expected:
        '旧版可读，外部刷新后拒绝覆盖。两版并存时先读新版，切回旧版后标记清除且新版记录不变。',
      conditions: ['identity/legacy', 'identity/race', 'identity/flag'],
      scope: '只核对凭据选择与冲突保护，未验无标记的单独新版、真实登录与 agy 重启。'
    },
    async () => {
      await verifyVitestGroup(file, [
        [
          suite,
          'falls back to legacy for detection and refuses to overwrite a credential changed during CAS'
        ],
        [suite, 'follows the active slot when both Windows credential targets are populated']
      ])
      return '已有检查通过，旧版刷新值保留，冲突写入未生效。两版并存时按标记读新版，切换后读到所选旧账户，新版记录未变。'
    }
  )
)
