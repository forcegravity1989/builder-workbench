import { createRequire } from 'node:module'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M020-03',
      title: '同一台电脑上报一批用量后，仍可使用一次工件发布额度',
      scene: '同一分钟内先上传两条工作树操作，再发布两份工件。',
      precondition: '只监听回环地址的临时服务，统计和工件各限每分钟一次。数据和工件均为合成样本。',
      action: '上传两条带不同时间和编号的操作并从接收目录读回，再从同一地址连续发布两份工件',
      expected: '收件目录能找回两条操作，重复上报被限流。第一份工件发布成功，第二份被限流。',
      conditions: ['transport/quota'],
      scope: '核对真实服务的批次接收和工件独立写入额度，未连推广版客户端或外部服务。'
    },
    async () => {
      const { startTestServer, writeRequest } = createRequire(__filename)(
        '../../../../services/bw-share/test/helpers.mjs'
      )
      const server = await startTestServer({ rateLimitPerMinute: 1 })
      try {
        expect(new URL(server.base).hostname).toBe('127.0.0.1')
        const now = Date.now()
        const batch = [1, 2].map((index) => ({
          id: `action-${index}`,
          install: 'test-device',
          at: new Date(now - 1000 * index).toISOString(),
          event: 'bw_usage_action',
          version: '1',
          attributes: { action_id: 'worktree.create' }
        }))
        const headers = { 'x-upload-token': (await server.usageTokens.issue()).token }
        const url = `${server.base}/api/usage-batches`
        const response = await writeRequest(url, batch, headers)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ stored: true })
        expect((await writeRequest(url, batch, headers)).status).toBe(429)
        const root = path.join(server.dataDir, 'usage-batches')
        const files = await readdir(root, { recursive: true, withFileTypes: true })
        const actual = await Promise.all(
          files
            .filter((f) => f.isFile())
            .map(async (f) => JSON.parse(await readFile(path.join(f.parentPath, f.name), 'utf8')))
        )
        expect(actual).toHaveLength(2)
        expect(actual).toEqual(expect.arrayContaining(batch))
        const publish = () =>
          writeRequest(`${server.base}/api/shares`, {
            content: '<!doctype html><title>Test</title>',
            fileName: 'report.html'
          })
        expect((await publish()).status).toBe(201)
        expect((await publish()).status).toBe(429)
        return '已读回两条不同操作。统计第二次写入被限流，工件仍能成功发布一次，第二份才受限。'
      } finally {
        await server.close()
      }
    }
  )
)
