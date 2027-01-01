import type { Page } from '@playwright/test'
import { PNG } from 'pngjs'
import { z } from 'zod'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import type { Pair } from './read-only-pair'

async function upload(page: Page, botId: string, color: number) {
  const image = new PNG({ width: 512, height: 512 })
  image.data.fill(color)
  for (let i = 3; i < image.data.length; i += 4) {
    image.data[i] = 255
  }
  const png = PNG.sync.write(image).toString('base64')
  const reply = await page.evaluate(
    async (params) => {
      const result = await window.api.runtime.call({ method: 'bots.avatar.upload', params })
      if (!result.ok) {
        throw new Error('主机未保存测试头像')
      }
      return result.result
    },
    { botId, png }
  )
  const { bot } = z
    .object({
      bot: z.object({
        id: z.literal(botId),
        avatarRevision: z.number().int().positive(),
        avatarRevisionEpoch: z.string().optional()
      })
    })
    .parse(reply)
  return {
    botId,
    catalogRevision: bot.avatarRevision,
    catalogEpoch: bot.avatarRevisionEpoch
  }
}

export async function checkAvatars(
  { host, guest }: Pair,
  selector: string,
  team: string,
  personal: string
) {
  const read = (
    params: { botId: string; catalogRevision?: number; catalogEpoch?: string },
    local = false
  ) =>
    (local ? host : guest).page.evaluate(
      async ({ params, selector, local }) => {
        const method = 'bots.avatar.read'
        const reply = local
          ? await window.api.runtime.call({ method, params })
          : await window.api.runtimeEnvironments.call({ selector, method, params })
        if (!reply.ok) {
          throw new Error('读取头像请求失败，无法判断返回内容')
        }
        return reply.result
      },
      { params, selector, local }
    )
  const old = await upload(host.page, team, 51)
  await upload(host.page, personal, 123)
  const current = await upload(host.page, team, 201)
  expect(current.catalogRevision).toBeGreaterThan(old.catalogRevision)
  const image = z.object({ png: z.string().min(1) })
  const visible = image.parse(await read({ botId: team }, true))
  const hidden = image.parse(await read({ botId: personal }, true))
  expect(visible.png === hidden.png).toBe(false)
  expect(await read(current, true)).toMatchObject({ revision: current.catalogRevision })
  expect(image.parse(await read({ botId: team })).png === visible.png).toBe(true)
  for (const request of [{ botId: personal }, old, current]) {
    expect(await read(request)).toEqual({ png: null })
  }
  return '只读端取得与主人一致的当前头像，个人助手、旧版本和有效版本请求均仅返回空图片。'
}
