import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M208-19',
      title: '收回起草助手时停止待领和传输中的附件，旧文件和校对助手不受影响',
      scene: '已授权的配对电脑向起草助手发两次带附件请求。主人分别在尚未取件和读取首块后收回助手。',
      precondition:
        '独立进程使用临时附件目录和配对库。预先保留已收件的会话与附件，接单和发文件均已允许。',
      action:
        '撤权后重放第一次请求，第二次读到首块时撤权，再读旧会话和文件，并按原有授权核对校对助手的新文件',
      expected:
        '两次均只有对应退信，无新增文件、认领或执行。重新公开不会恢复旧请求。旧记录和文件可读，另一位助手仍能传完整文件，两项授权不变。',
      conditions: ['revoke/files', 'revoke/history'],
      scope:
        '真实入队、审批复核、分块读写、附件存储和收件库。传输在进程内转接，历史记录直接入库，认领通过回调记录。未验真机、界面或模型执行。'
    },
    async () => {
      const dir = test.info().outputPath('attachments')
      await mkdir(dir, { recursive: true })
      const script = test.info().outputPath('transfer.cjs')
      await build({
        entryPoints: ['tests/monica-e2e/cases/scripts/paired-transfer-check.ts'],
        platform: 'node',
        format: 'cjs',
        bundle: true,
        packages: 'external',
        outfile: script
      })
      const { stdout } = await promisify(execFile)(process.execPath, [script, dir], {
        windowsHide: true,
        timeout: 60000,
        env: {
          ...process.env,
          HOME: dir,
          USERPROFILE: dir,
          APPDATA: dir,
          LOCALAPPDATA: dir,
          XDG_DATA_HOME: dir
        }
      })
      const result = JSON.parse(stdout)
      expect(result).toEqual({ before: 0, interrupted: 196608, retained: 2 })
      return `撤权两次分别读取 ${result.before} 和 ${result.interrupted} 字节，均退信且未完成取件。保留的两份会话及附件分别与起草、校对的记录和原文件一致。`
    }
  )
)
