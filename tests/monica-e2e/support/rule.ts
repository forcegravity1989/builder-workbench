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
  related?: Record<string, string[]>
}

export function ruleCase(rule: Rule, verify: () => Promise<string>) {
  const { id, title, scene, precondition, scope, action, expected, conditions } = rule
  const behavior = id.split('-')[0]
  function bind(keys: string[]) {
    if (!action.trim() || !keys.length || new Set(keys).size !== keys.length) {
      throw new Error(`${id} 缺少操作或唯一的验收条件`)
    }
    return Object.fromEntries(keys.map((key) => [key, action]))
  }
  if (!expected.trim()) {
    throw new Error(`${id} 缺少预期`)
  }
  const related = Object.entries(rule.related ?? {})
  const bindings = Object.fromEntries(related.map(([row, keys]) => [row, bind(keys)]))
  const ids = [[behavior, conditions] as const, ...related].flatMap(([row, keys]) =>
    keys.map((key) => `${row}/${key}`)
  )
  return [
    `${id} · ${title}`,
    {
      annotation: [
        ...pointNotes(behavior, bind(conditions), bindings),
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
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids }),
          contentType: 'application/json'
        })
      })
    }
  ] as const
}
