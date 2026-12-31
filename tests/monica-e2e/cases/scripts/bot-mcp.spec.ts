import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { promisify } from 'node:util'
import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M125-03',
      title: '只给一位助手开放主机工具，停用或清空主机清单后新聊天不再获得工具',
      scene: '主机有一个通用工具和一个仅限专用工作区的工具，只有甲助手获准使用主机工具。',
      precondition:
        '隔离进程内使用临时工具清单、两个助手目录和模拟的助手身份。普通聊天不在专用工作区。',
      action:
        '比较两位助手的启动清单与连接权限，再停用、恢复通用工具并移除全部工具，逐次读取新聊天清单',
      expected:
        '甲只有通用工具，即使指定专用工作区也不能连接专用工具。乙未授权仍为空。停用和清空后普通聊天均无工具且不能连接原服务，恢复时可用。',
      conditions: ['chat/disabled', 'chat/empty', 'bot/on'],
      scope:
        '检查实际启动清单与连接准入。助手开关作为输入。未操作设置界面、启动外部服务或让模型实际调用工具。'
    },
    async () => {
      const root = test.info().outputPath('profile')
      await mkdir(root, { recursive: true })
      const script = test.info().outputPath('mcp-check.cjs')
      await build({
        entryPoints: ['tests/monica-e2e/cases/scripts/bot-mcp-check.ts'],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        packages: 'external',
        outfile: script
      })
      const { stdout } = await promisify(execFile)(process.execPath, [script, root], {
        windowsHide: true,
        timeout: 60000,
        env: {
          ...process.env,
          HOME: root,
          USERPROFILE: root,
          APPDATA: root,
          LOCALAPPDATA: root,
          XDG_DATA_HOME: root
        }
      })
      const result = JSON.parse(stdout)
      expect(result).toEqual({ enabled: ['shared'], disabled: [], empty: [] })
      return `甲得到 ${result.enabled.join('、')}，乙未授权且被拒。普通聊天停用后有 ${result.disabled.length} 项，恢复后重新出现，清空后有 ${result.empty.length} 项。`
    }
  )
)
