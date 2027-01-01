import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { BOT_SHARE_PREFIX } from '../../../../src/shared/workbench/share-server'
import { parseBotShareId } from '../../../../src/shared/skills/sharing/skill-share-link'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M288632228371721700436724018731-02',
      title: '旧 Orca 链接不能用于创建助手，自建链接可以进入审核',
      scene: '接收者分别使用旧版网页、深链和自建服务地址开始审核。',
      precondition: '使用 Monica 桌面调用身份，替代下载服务只记录进入审核的分享编号。',
      action: '从三个地址解析编号，提交给创建前的审核入口并核对请求记录',
      expected: '两种旧地址均被明确拒绝，只有自建地址的编号交给审核服务。',
      conditions: ['receive/legacy'],
      scope: '只检查审核入口的拒绝和放行，不请求外部服务、不创建副本。'
    },
    async () => {
      const { BOT_SHARE_RECEIVE_METHODS } =
        await import('../../../../src/main/runtime/rpc/methods/bots-share-receive')
      const [review] = BOT_SHARE_RECEIVE_METHODS
      expect(review.name).toBe('bots.share.review')
      const requests: string[] = []
      const stub = {
        caller: { kind: 'desktop' },
        runtime: {
          bots: { assertEnabled() {} },
          botShares: async () => ({
            async review(shareId: string) {
              requests.push(shareId)
              return null
            }
          })
        }
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this isolated handler reads only the caller, feature status and review service.
      const context = stub as unknown as Parameters<typeof review.handler>[1]
      const submit = (url: string) => {
        const shareId = parseBotShareId(url)
        expect(shareId).toBeTruthy()
        return review.handler(review.params.parse({ shareId }), context)
      }
      const previous = process.env.WORKBENCH_SHELL
      try {
        process.env.WORKBENCH_SHELL = '1'
        for (const old of ['https://app.orca.dev/bots/share/old123', 'orca://bots/share/old123']) {
          await expect(submit(old)).rejects.toThrow('Orca Bot links are unavailable in Monica.')
        }
        expect(requests).toHaveLength(0)
        const id = `bw_${'a'.repeat(32)}`
        await submit(BOT_SHARE_PREFIX + id)
        expect(requests).toEqual([id])
        return '两种旧地址均在下载审核前被拒，自建服务编号进入审核一次。'
      } finally {
        if (previous === undefined) {
          delete process.env.WORKBENCH_SHELL
        } else {
          process.env.WORKBENCH_SHELL = previous
        }
      }
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M288632228371721700436724018731-03',
      title: '接收设备可下载助手副本，但不能管理发布设备的链接',
      scene: '另一台设备持有已发布的链接，也有自己的上传授权。',
      precondition: '沿用自建服务的回环夹具，两个独立的临时设备授权。',
      action: '发布后从另一设备查管理清单、尝试撤回和更新，再让原设备更新并撤回',
      expected: '另一设备看不到管理项，撤回和更新均拒绝。公开下载内容一致，原设备仍能管理。',
      conditions: ['manage/owner'],
      scope: '验证服务端的设备权限，不操作管理窗口或已安装的副本。'
    },
    async () => {
      const file = 'services/bw-share/test/bot-shares.test.mjs'
      const title =
        'Bot links bind updates and withdrawal to the publishing device and pin downloads'
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ['--test', '--test-reporter=tap', `--test-name-pattern=^${title}$`, file],
        { windowsHide: true, timeout: 60000 }
      )
      expect(stdout.split(/\r?\n/).filter((line) => /^ok \d+ - /.test(line))).toEqual([
        `ok 1 - ${title}`
      ])
      expect(stdout).toMatch(/^# pass 1\r?$/m)
      await test.info().attach('既有检查', {
        body: JSON.stringify({ file, title, status: 'passed' }),
        contentType: 'application/json'
      })
      return '既有服务检查通过。另一设备管理清单为空，两次管理请求均返回 404，发布设备可更新和撤回。'
    }
  )
)
