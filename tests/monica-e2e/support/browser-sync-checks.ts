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

// Reuse the live sync checks. A screenshot alone cannot satisfy a step if its check disappeared.
export async function browserChecks(
  page: Page,
  info: TestInfo,
  id: string,
  plan: Plan,
  config: object = {}
) {
  const [file, name] = (
    {
      M098: ['favicon', 'favicon'],
      M102: ['annotate', 'annotate'],
      M103: ['scroll', 'scroll'],
      M148: ['tray', 'trayDraft']
    } as Record<string, string[]>
  )[id]
  const run = load(`${root + file}.mjs`)[name]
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
              const [first, second] = readings as {
                badge?: { visible: boolean; y: number }
                badgeBefore?: { y: number }
                view?: { scrollTop: number }
                notes?: unknown[]
                markers?: unknown[]
                restored?: { y: number }
                bRequests?: number
                aRequests?: number
              }[]

              if (key === 'marker-before-inner-scroll') {
                return `原标记纵坐标 ${first.badgeBefore?.y}`
              }
              if (key === 'document-a-reload') {
                return `原页请求 ${first.aRequests} 次，保存记录 ${first.notes?.length} 条，恢复的标记纵坐标 ${second.restored?.y}，托盘正文和意图与刷新前一致。`
              }
              if (key === 'document-b-isolated') {
                return `新页请求 ${first.bRequests} 次，未读到原页批注、标记或编辑框。`
              }
              const pos = first.badge?.visible ? `纵坐标 ${first.badge.y}` : '已隐藏'
              return `内层滚动量 ${first.view?.scrollTop}，标记${pos}`
            }
            const [a, b] = readings as {
              requests?: number
              redirects?: number
              landingRequests?: number
              iconRequests?: number
              samples?: number
              hit?: number[]
              before?: boolean
              after?: boolean
            }[]
            switch (key) {
              case '02-same-reload':
                return `同页请求 ${a.requests} 次，图标未清空，刷新后蓝色图标解码成功。`
              case '03-cross-pending':
                return `站内请求 ${a.requests} 次，图标保留。重定向 ${b.redirects} 次，新站请求 ${b.landingRequests} 次，响应前旧图标已清除。`
              case '04-cross-without-icon':
                return `新图标请求 ${a.iconRequests} 次，通用图标可见。`
              case '05-cross-site-b-icon':
                return `新图标请求 ${a.iconRequests} 次，橙色图标已解码。重定向后共取样 ${a.samples} 次，蓝色图标未重现。`
              case 'collapsed':
                return `收起后网页在 (${b.hit?.join('，')}) 收到点击。`
              case '截图上绘制真实笔画':
                return `复制标注在绘制前${a.before ? '禁用' : '可用'}，绘制后${a.after ? '可用' : '禁用'}。`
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
