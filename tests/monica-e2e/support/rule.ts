import { test } from '@playwright/test'
import { pointNotes } from './point-notes'

type Rule = {
  id: string
  title: string
  scene: string
  precondition: string
  scope: string
  action: string
  expected: string
  conditions: string[]
}

export function ruleCase(rule: Rule, verify: () => Promise<string>) {
  const { id, title, scene, precondition, scope, action, expected, conditions } = rule
  const behavior = id.split('-')[0]
  if (
    !action.trim() ||
    !expected.trim() ||
    !conditions.length ||
    new Set(conditions).size !== conditions.length
  ) {
    throw new Error(`${id} 缺少操作、预期或唯一的验收条件`)
  }
  const bindings = Object.fromEntries(conditions.map((key) => [key, action]))
  return [
    `${id} · ${title}`,
    {
      annotation: [
        ...pointNotes(behavior, bindings),
        { type: '场景', description: scene },
        { type: '前提', description: precondition },
        { type: '范围', description: scope },
        { type: '环境', description: '普通脚本' }
      ]
    },
    async () => {
      const info = test.info()
      await test.step(action, async () => {
        await info.attach('预期', {
          body: JSON.stringify({ action, expected }),
          contentType: 'application/json'
        })
        const actual = await verify()
        if (!actual.trim()) {
          throw new Error('缺少实测结果')
        }
        await info.attach('实测', { body: actual, contentType: 'text/plain' })
        const ids = conditions.map((key) => `${behavior}/${key}`)
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids }),
          contentType: 'application/json'
        })
      })
    }
  ] as const
}
