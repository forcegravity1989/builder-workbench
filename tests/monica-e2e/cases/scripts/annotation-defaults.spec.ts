import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

const file =
  'src/renderer/src/components/browser-pane/assemble-chrome/toolbar/browser-annotate-shortcut.test.ts'
const suite = 'browser standalone annotate button toggle policy'
test(
  ...ruleCase(
    {
      id: 'M102-03',
      title: '首次使用时 Monica 默认开启独立批注，Orca 默认关闭',
      scene: '比较两种产品没有保存偏好时的默认值。',
      precondition: '分别传入缺失和空配置，并用显式开关作对照。',
      action: '计算两种产品的独立批注开关',
      expected: '未配置时只有 Monica 开启，显式选择优先。',
      conditions: ['toggle/default'],
      scope: '只核对默认值和覆盖规则，未启动两款新装应用，不证明实际工具栏。'
    },
    async () => {
      await verifyVitestGroup(file, [
        [suite, 'defaults on in Monica and off in vanilla Orca when unset'],
        [suite, 'respects explicit boolean overrides in both shells']
      ])
      return '已有检查通过，缺失与空配置均按产品区分默认值，两种产品都服从显式开关。'
    }
  )
)
