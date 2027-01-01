import { expect, test } from '@playwright/test'
import { buildPresentationAnnotationPrompt } from '../../../../src/shared/presentation/pptx-annotation-prompt'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M357410316688217671420976856945-01',
      title: '幻灯片图形重叠时点中前景，跨页批注保留各自对象',
      scene: '卡片上叠有徽标，两页各有一条不同意见。',
      precondition: '使用已知位置的背景、标题、卡片和前景徽标，另备两页批注记录。',
      action: '点选徽标和卡片，框选重叠区域，再用两页记录生成给智能体的意见',
      expected:
        '点中徽标时不会误选卡片。框选结果徽标在前，卡片在后。标题和卡片意见保留文件与对象信息。',
      scope: '复用图形定位和批注生成规则。两组输入各自核对，未验证编辑器绘制和实际发送。',
      conditions: ['targets/pick', 'targets/prompt']
    },
    async () => {
      const suite = 'pptx-hit-test and annotation prompt'
      await verifyVitestGroup('src/shared/presentation/pptx-hit-test-and-prompt.test.ts', [
        [suite, 'picks highest zOrder foreground shape and skips full-bleed empty backdrop'],
        [suite, 'ranks overlapping shapes in marquee region and excludes empty backdrop'],
        [suite, 'builds structured Agent annotation prompt for both shape and region targets']
      ])
      const prompt = buildPresentationAnnotationPrompt({
        filePath: 'docs/demo.pptx',
        annotations: [1, 2].map((n) => ({
          id: String(n),
          slideNumber: n,
          createdAt: 0,
          comment: n === 1 ? '改标题' : '改卡片',
          target: {
            kind: 'shape' as const,
            shapeId: String(n + 10),
            shapeName: n === 1 ? '标题' : '卡片',
            shapeKind: 'text' as const,
            rect: { x: 0, y: 0, w: 90, h: 40 },
            textSummary: ''
          }
        }))
      })
      const entries = prompt.split(/\n\n/).filter((s) => s.includes('shapeId='))
      expect(entries).toHaveLength(2)
      expect(entries[0]).toMatch(/第 1 页 · 标题 .*Slide 1 .*改标题/s)
      expect(entries[1]).toMatch(/第 2 页 · 卡片 .*Slide 2 .*改卡片/s)
      return '重叠处选中徽标，框选先列徽标再列卡片。文件名、版本标记、标题对象和两条意见均匹配。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M357410316688217671420976856945-02',
      title: '修改 PPT 预览选项，清理后显示回执中的文件数',
      scene: '在编辑器设置中调整演示文稿预览。',
      precondition: '载入默认设置，测试缓存服务返回已清理三份文件。',
      action: '分别关闭预览、选择 Office 高清、关闭热点，再点清理缓存',
      expected: '三个选项各自写入对应值，清理只请求一次，页面显示清理了三份文件。',
      scope: '复用设置区组件检查。未验证设置搜索、重开或磁盘文件。',
      conditions: ['settings/controls']
    },
    async () => {
      test.setTimeout(165000)
      await verifyVitestGroup(
        'src/renderer/src/components/settings/editor/PresentationSettingsSection.test.tsx',
        [
          [
            'PresentationSettingsSection',
            'updates PPT preview settings and invokes presentation cache clear IPC'
          ]
        ],
        { timeoutMs: 150000 }
      )
      return '三个设置请求值与选项相符，清理请求一次，回执和提示都是三份文件。'
    }
  )
)
