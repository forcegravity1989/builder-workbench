import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CLAUDE_HOOK_PLUGIN_NAME } from '../../../../src/shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { TUI_AGENT_AUTO_PICK_ORDER } from '../../../../src/shared/agent-launch/catalog/tui-agent-selection'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test as base } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRestart, type RestartShell } from '../../support/restart'

type FixtureHook = { type: 'command'; command: string; args?: string[]; timeout: number }

function prepare(dir: string) {
  const home = realpathSync.native(join(dir, 'home'))
  const entry = join(home, '.orca', 'agent-hooks', 'claude-hook.cmd')
  const settings = join(home, '.claude', 'settings.json')
  const plugin = join(dir, 'claude-hook-plugin', CLAUDE_HOOK_PLUGIN_NAME, 'hooks', 'hooks.json')
  const profile = join(dir, 'orca-data.json')
  const data = JSON.parse(readFileSync(profile, 'utf8'))
  // Refresh runs before CLI detection. Prevent fresh installs from replacing the migrated entries.
  data.settings.agentStatusHooksEnabled = true
  data.settings.disabledTuiAgents = [...TUI_AGENT_AUTO_PICK_ORDER]
  writeFileSync(profile, JSON.stringify(data))
  mkdirSync(dirname(entry), { recursive: true })
  mkdirSync(dirname(settings), { recursive: true })
  writeFileSync(entry, '@echo off\r\nexit /b 1\r\n')
  const legacy: FixtureHook = {
    type: 'command',
    command: join(dirname(entry), 'orca-agent-hook.exe'),
    args: ['claude', entry],
    timeout: 17
  }
  function config(hook: FixtureHook) {
    return {
      permissions: { allow: ['Read'], deny: ['Bash(git push:*)'] },
      hooks: {
        PreToolUse: [
          {
            matcher: 'Read|Bash',
            hooks: [
              { type: 'command', command: 'personal-before.cmd', args: ['keep me'] },
              hook,
              { ...legacy, args: ['claude', join(home, 'personal.cmd')] }
            ]
          }
        ],
        PermissionRequest: [{ matcher: 'Bash', hooks: [hook] }]
      }
    }
  }
  const original = config(legacy)
  writeFileSync(settings, JSON.stringify(original))
  return { entry, settings, plugin, original, config }
}

type Fixture = ReturnType<typeof prepare>
const test = base.extend<{ startup: { shell: RestartShell; files: Fixture } }>({
  startup: async ({ browserName }, use, info) => {
    expect(browserName).toBe('chromium')
    test.skip(process.platform !== 'win32', '仅 Windows 的旧版钩子格式')
    let files: Fixture
    await withRestart(
      info,
      (shell) => use({ shell, files }),
      (dir) => {
        files = prepare(dir)
      }
    )
  },
  workbenchPage: async ({ startup }, provide) => provide(startup.shell.page)
})

function readMigration(files: Fixture, path: string) {
  const raw = readFileSync(path, 'utf8')
  const value = JSON.parse(raw)
  const command: string = value.hooks.PreToolUse[0].hooks[1].command
  if (command !== files.entry.replaceAll('\\', '/')) {
    const encoded = /powershell\.exe"? -NoProfile -EncodedCommand ([\w+/=]+)$/i.exec(command)
    expect(encoded).not.toBeNull()
    const script = Buffer.from(encoded![1]!, 'base64').toString('utf16le')
    expect(script).toContain("Join-Path $env:USERPROFILE '.orca\\agent-hooks\\claude-hook.cmd'")
    expect(script).toContain('& $scriptPath')
  }
  expect(value).toEqual(files.config({ type: 'command', command, timeout: 17 }))
  expect(readFileSync(files.entry, 'utf8')).toContain('claude-hook-impl.cmd')
  return raw
}

const first = '升级后启动 Monica，检查 Claude 的工具和权限钩子'
const again = '退出再启动 Monica，对照两次保存的 Claude 配置'
const ids = ['M116/hooks/upgrade']

test(
  'M116-01 · Windows 升级后连续启动两次，Claude 托管钩子不重复，个人设置不变',
  {
    annotation: [
      ...pointNotes('M116', { 'hooks/upgrade': [first, again] }),
      { type: '环境', description: '本机重启' },
      {
        type: '场景',
        description: '已有的 Claude 钩子把命令和参数分开保存，Cursor 导入只读命令。'
      },
      {
        type: '前提',
        description:
          '隔离 Windows 配置含两个旧版托管事件、个人钩子和权限规则。关闭 CLI 安装，仅刷新已有脚本。'
      },
      {
        type: '范围',
        description:
          '截图仅记录桌面启动，判据来自磁盘配置。未运行 CLI，不验证导入、事件上报或实际授权。'
      }
    ]
  },
  async ({ startup: { files, shell } }, info) => {
    let saved = ''
    for (const action of [first, again]) {
      if (action === again) {
        await shell.restart(() => {
          expect(readFileSync(files.settings, 'utf8')).toBe(saved)
          // The plugin is refreshed last. Its independent old entry witnesses the second pass.
          mkdirSync(dirname(files.plugin), { recursive: true })
          writeFileSync(files.plugin, JSON.stringify({ hooks: files.original.hooks }))
        })
      }
      const proof = await evidence(shell.page, info)
      try {
        await proof.check(
          action,
          '两个事件各有一条可独立调用脚本的托管命令，个人钩子顺序、参数和权限不变，重启不改配置。',
          shell.page.locator('body'),
          async () => {
            await expect(async () => {
              if (action === again) {
                expect(JSON.parse(readFileSync(files.plugin, 'utf8')).hooks).toEqual(
                  JSON.parse(saved).hooks
                )
              }
              const current = readMigration(files, files.settings)
              if (action === again) {
                expect(current).toBe(saved)
              }
              saved = current
            }).toPass({ timeout: 20_000 })
            const repeat = action === again ? '第二次刷新后配置逐字相同。' : ''
            return `工具调用前、请求权限时各有一条独立命令。两个个人钩子和权限规则均保留。${repeat}`
          },
          ids
        )
      } finally {
        await proof.close()
      }
    }
  }
)
