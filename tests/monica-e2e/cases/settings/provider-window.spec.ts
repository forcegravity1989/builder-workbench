import { randomUUID } from 'node:crypto'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { waitForSessionReady } from '../../../e2e/desktop/renderer-probes/store'
import { findPageByWindowKey } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-assertions'
import {
  claimNewWindow,
  closeWindowByKey
} from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

test.use({ trace: 'off' })

const read = '在项目副窗核对主窗刚登记的提供商'
const limits = '在副窗尝试查看完整测试值和改名'
const unchanged = '回到主窗口核对保存结果'

test(
  'M201-01 · 在项目副窗能看到模型接入状态，不能查看完整密钥或改名',
  {
    annotation: [
      ...pointNotes('M201', {
        'window/read': read,
        'window/secret': limits,
        'window/write': [limits, unchanged]
      }),
      {
        type: '场景',
        description: '主窗口登记测试提供商，打开同一项目的独立窗口，核对两处的管理权限。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '隔离的空白档案和示例仓库。提供商使用无效测试域名和临时生成的示例值。'
      },
      {
        type: '范围',
        description:
          '副窗截图用于识别窗口。状态、拒绝结果和版本通过桌面接口读回，不验证真实供应商连接和登录。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    const name = `测试提供商 ${randomUUID().slice(0, 8)}`
    const input = {
      name,
      endpoints: [
        {
          id: randomUUID(),
          protocol: 'openai-chat' as const,
          baseUrl: 'https://model.example.invalid/v1',
          models: ['sample']
        }
      ]
    }
    const { repoId, ref } = await page.evaluate(async (input) => {
      const repo = window
        .__store!.getState()
        .repos.find((r) => !r.executionHostId || r.executionHostId === 'local')
      const api = window.api.agentModelConnection
      if (!repo || !api) {
        throw new Error('本机测试项目或模型接入不可用')
      }
      const key = crypto.randomUUID()
      const saved = await api.save({ ...input, key })
      if (!saved.ok) {
        throw new Error(`无法在主窗保存测试提供商：${saved.code}`)
      }
      const ref = { id: saved.value.id, expectedRevision: saved.value.revision }
      const own = await api.readProviderKey(ref)
      if (!own.ok || own.value.key !== key) {
        throw new Error('主窗未能读回刚生成的示例值')
      }
      return { repoId: repo.id, ref }
    }, input)
    const id = await claimNewWindow(page, { kind: 'project', hostId: 'local', repoId })
    try {
      const child = await findPageByWindowKey(electronApp, id)
      await waitForSessionReady(child)
      const scope = child.locator(
        `[data-scoped-window-sidebar][data-project-window-repo-id="${repoId}"]`
      )
      await expect(scope).toBeVisible()
      const view = await evidence(child, info)
      try {
        await view.check(
          read,
          '副窗能读到同一提供商的名称和密钥掩码，摘要不含完整示例值。',
          scope,
          async () => {
            const visible = await child.evaluate(async (ref) => {
              const result = await window.api.agentModelConnection!.list('providers')
              if (!result.ok) {
                throw new Error('副窗无法获取提供商列表')
              }
              const row = result.value.providers.find((p) => p.id === ref.id)
              return {
                name: row?.name,
                revision: row?.revision,
                masked:
                  row?.keyHint?.hiddenCount === 28 &&
                  row.keyHint.head.length === 4 &&
                  row.keyHint.tail.length === 4,
                exposed: !!row && Object.hasOwn(row, 'key')
              }
            }, ref)
            expect(visible).toEqual({
              name,
              revision: ref.expectedRevision,
              masked: true,
              exposed: false
            })
            return `${name} 的名称和版本一致，列表只提供掩码。`
          },
          ['M201/window/read']
        )
        await view.check(
          limits,
          '两项操作均被拒绝，副窗仍停在原项目。',
          scope,
          async () => {
            const denied = await child.evaluate(
              async ({ ref, endpoints }) => {
                const api = window.api.agentModelConnection!
                const lookup = await api.readProviderKey(ref)
                const rename = await api.save({ ...ref, endpoints, name: '副窗改名' })
                return [lookup, rename].map((r) => !r.ok && r.code === 'unavailable')
              },
              { ref, endpoints: input.endpoints }
            )
            expect(denied).toEqual([true, true])
            await expect(scope).toBeVisible()
            return '副窗无权读取完整示例值，也无权保存改名。'
          },
          ['M201/window/secret', 'M201/window/write']
        )
      } finally {
        await view.close()
      }
    } finally {
      await closeWindowByKey(electronApp, id)
    }
    const main = await evidence(page, info)
    try {
      await page.evaluate(() => {
        const state = window.__store!.getState()
        state.openSettingsTarget({ pane: 'accounts', repoId: null })
        state.openSettingsPage()
      })
      const original = page.getByRole('button', { name: new RegExp(name) })
      await main.check(
        unchanged,
        '主窗仍显示原名，保存版本没有变化。',
        original,
        async () => {
          await expect(original).toBeVisible()
          const revision = await page.evaluate(async (id) => {
            const current = await window.api.agentModelConnection!.list('providers')
            return current.ok && current.value.providers.find((p) => p.id === id)?.revision
          }, ref.id)
          expect(revision).toBe(ref.expectedRevision)
          return `${name} 的版本仍为 ${revision}。`
        },
        ['M201/window/write']
      )
    } finally {
      await main.close()
    }
  }
)
