import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { downloadResumableUpdate } from '../../../../src/main/updater/resumable-update-download'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M136-02',
      title: '更新中断后接着下载，服务改发整包时直接使用整包',
      scene: '网络恢复时，同一个更新包可能只返回剩余内容，也可能重新发送整包。',
      precondition: '在本轮输出目录中断两次独立下载。保留第一份片段，损坏第二份片段。',
      action: '恢复下载，核对断点、请求次数和交给安装器的字节',
      expected:
        '两次都从第 4097 字节请求。剩余内容与好片段合成原包，整包直接替换坏片段，都只请求一次。',
      conditions: ['resume/resume', 'resume/full'],
      scope: '调用真实下载与校验逻辑，模拟网络响应。未断开系统网络，未运行安装器。'
    },
    async () => {
      const data = Buffer.from('Monica update '.repeat(1024))
      const artifact = {
        url: 'https://example.test/monica-windows-setup.exe',
        size: data.length,
        sha512: createHash('sha512').update(data).digest('base64')
      }
      const observations: string[] = []
      for (const status of [206, 200]) {
        const cacheDir = test.info().outputPath(`download-${status}`)
        const options = { cacheDir, signal: new AbortController().signal, retries: 0 }
        let sent = false
        await expect(
          downloadResumableUpdate(artifact, {
            ...options,
            onChunk: async () => {},
            fetch: async () =>
              new Response(
                new ReadableStream<Uint8Array>({
                  pull(controller) {
                    if (sent) {
                      controller.error(new TypeError('net::ERR_CONTENT_LENGTH_MISMATCH'))
                    } else {
                      sent = true
                      controller.enqueue(data.subarray(0, 4096))
                    }
                  }
                })
              )
          })
        ).rejects.toThrow(/MISMATCH/)
        const files = await readdir(cacheDir)
        expect(files).toHaveLength(1)
        const part = join(cacheDir, files[0]!)
        expect(await readFile(part)).toEqual(data.subarray(0, 4096))
        if (status === 200) {
          await writeFile(part, Buffer.alloc(4096))
          expect(await readFile(part)).toEqual(Buffer.alloc(4096))
        }
        const requests: (string | null)[] = []
        const chunks: Uint8Array[] = []
        await downloadResumableUpdate(artifact, {
          ...options,
          onChunk: async (chunk) => {
            chunks.push(chunk)
          },
          fetch: async (_, init) => {
            requests.push(new Headers(init.headers).get('range'))
            return status === 200
              ? new Response(data)
              : new Response(data.subarray(4096), {
                  status,
                  headers: { 'Content-Range': `bytes 4096-${data.length - 1}/${data.length}` }
                })
          }
        })
        expect(requests).toEqual(['bytes=4096-'])
        const received = Buffer.concat(chunks)
        expect(received).toEqual(data)
        observations.push(
          `响应 ${status}，请求 ${requests.join('、')}，逐字节核对 ${received.length} 字节`
        )
      }
      return observations.join('。')
    }
  )
)
