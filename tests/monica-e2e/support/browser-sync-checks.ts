import { z } from 'zod'
import { createRequire } from 'node:module'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { evidence, FailedObservation } from './evidence'
import { pointNotes } from './point-notes'

const load = createRequire(__filename)
const root = '../../../.claude/skills/orca-sync-eval/'
export function scrollRepo(parent: string): string {
  return load(`${root}fixture.mjs`).createFixture(parent)
}

type Stage = [action: string, expected: string, conditions: string[], checks: string[]]
type Plan = Record<string, Stage>
export function browserNotes(id: string, plan: Plan, scene: string, setup: string, scope: string) {
  const bindings: Record<string, string[]> = {}
  for (const [action, , conditions] of Object.values(plan)) {
    for (const key of conditions) {
      ;(bindings[key] ??= []).push(action)
    }
  }
  return [
    ...pointNotes(id, bindings),
    { type: '环境', description: '本机工作树' },
    { type: '场景', description: scene },
    { type: '前提', description: setup },
    { type: '范围', description: scope }
  ]
}

type BrowserFixture = {
  port?: number
  M103?: { repo: string }
  M096?: { url: string; content: { 常用链接: string } }
}
const source: Record<string, [string, string]> = {
  M098: ['favicon', 'favicon'],
  M102: ['annotate', 'annotate'],
  M103: ['scroll', 'scroll'],
  M148: ['tray', 'trayDraft']
}
const coordinate = z.object({ y: z.number() })
const requests = z.object({ requests: z.number() })
const announced = z.object({ iconRequests: z.number() })

// Reuse the live sync checks. A screenshot alone cannot satisfy a step if its check disappeared.
export async function browserChecks(
  page: Page,
  info: TestInfo,
  id: string,
  plan: Plan,
  config: BrowserFixture = {}
) {
  const [file, name] = source[id]
  const run = load(`${root}${file}.mjs`)[name]
  const proof = await evidence(page, info)
  const pending = new Set(Object.keys(plan))
  const errors: unknown[] = []
  const results = new Map<string, unknown>()
  let current = '准备网页'
  try {
    await run({
      page,
      config,
      step(label: string) {
        current = label
      },
      check(label: string, ok: unknown, detail?: unknown) {
        if (!ok) {
          throw new FailedObservation(`${current}，未满足 ${label}`)
        }
        results.set(label, detail ?? true)
      },
      async shot(key: string, target: Locator) {
        if (key === 'm103-interrupted') {
          await proof.screen('失败现场').catch(() => {})
          return
        }
        const stage = plan[key]
        if (!Object.hasOwn(plan, key)) {
          return
        }
        if (!pending.has(key)) {
          throw new FailedObservation(`重复检查阶段 ${key}`)
        }
        const [action, expected, conditions, checks] = stage
        await proof.check(
          action,
          expected,
          target,
          async () => {
            for (const label of checks) {
              if (!results.has(label)) {
                throw new FailedObservation(`未取得读回 ${label}`)
              }
            }
            const readings = checks.map((label) => results.get(label))
            // Only attach data from these synthetic loopback pages, never initial settings or layout.
            await info.attach(`读回-${action}`, {
              body: JSON.stringify(readings),
              contentType: 'application/json'
            })
            for (const label of checks) {
              results.delete(label)
            }
            if (id === 'M103') {
              const [first, second] = readings
              if (key === 'marker-before-inner-scroll') {
                const { badgeBefore } = z.object({ badgeBefore: coordinate }).parse(first)
                return `原标记纵坐标 ${badgeBefore.y}`
              }
              if (key === 'document-a-reload') {
                const { aRequests, notes } = z
                  .object({ aRequests: z.number(), notes: z.array(z.unknown()) })
                  .parse(first)
                const { restored } = z.object({ restored: coordinate }).parse(second)
                return `原页请求 ${aRequests} 次，保存记录 ${notes.length} 条，恢复的标记纵坐标 ${restored.y}，托盘正文和意图与刷新前一致。`
              }
              if (key === 'document-b-isolated') {
                const { bRequests } = z.object({ bRequests: z.number() }).parse(first)
                return `新页请求 ${bRequests} 次，未读到原页批注、标记或编辑框。`
              }
              const { badge, view } = z
                .object({
                  badge: z.object({ visible: z.boolean(), y: z.number().nullish() }).nullish(),
                  view: z.object({ scrollTop: z.number() })
                })
                .parse(first)
              const pos = badge?.visible ? `纵坐标 ${coordinate.parse(badge).y}` : '已隐藏'
              return `内层滚动量 ${view.scrollTop}，标记${pos}`
            }
            const [a, b] = readings
            switch (key) {
              case '02-same-reload':
                return `同页请求 ${requests.parse(a).requests} 次，图标未清空，刷新后蓝色图标解码成功。`
              case '03-cross-pending': {
                const hop = z
                  .object({ redirects: z.number(), landingRequests: z.number() })
                  .parse(b)
                return `站内请求 ${requests.parse(a).requests} 次，图标保留。重定向 ${hop.redirects} 次，新站请求 ${hop.landingRequests} 次，响应前旧图标已清除。`
              }
              case '04-cross-without-icon':
                return `新图标请求 ${announced.parse(a).iconRequests} 次，通用图标可见。`
              case '05-cross-site-b-icon': {
                const { iconRequests, samples } = announced.extend({ samples: z.number() }).parse(a)
                return `新图标请求 ${iconRequests} 次，橙色图标已解码。重定向后共取样 ${samples} 次，蓝色图标未重现。`
              }
              case 'collapsed': {
                const { hit } = z.object({ hit: z.array(z.number()).min(2) }).parse(b)
                return `收起后网页在 (${hit.join('，')}) 收到点击。`
              }
              case '截图上绘制真实笔画':
                z.object({ before: z.literal(true), after: z.literal(true) }).parse(a)
                return '绘制前复制标注按钮禁用，实际画出笔画后按钮可用。'
              default:
                return checks.join('。')
            }
          },
          conditions.map((k) => `${id}/${k}`)
        )
        pending.delete(key)
      },
      async attempt(label: string, work: () => Promise<void>) {
        try {
          await work()
        } catch (error) {
          // The independent case deliberately reports a separate unavailable image fixture.
          if (
            id === 'M103' &&
            label === 'Paste a controlled synthetic image' &&
            error instanceof Error &&
            error.message === 'Blocked: no controlled image paste fixture is available'
          ) {
            await info.attach('未验贴图', { body: '缺少受控贴图夹具。', contentType: 'text/plain' })
          } else {
            errors.push(error)
          }
        }
      }
    })
    if (pending.size) {
      throw new FailedObservation(`缺少检查阶段 ${[...pending].join('、')}`)
    }
  } catch (error) {
    errors.unshift(error)
  } finally {
    await proof.close().catch((error) => errors.push(error))
  }
  if (errors.length === 1) {
    throw errors[0]
  }
  if (errors.length) {
    throw new AggregateError(errors, current, { cause: errors[0] })
  }
}

export function browserPlan(stages: Plan) {
  return stages
}
