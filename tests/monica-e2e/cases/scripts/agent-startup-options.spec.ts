import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M111-04',
      title: '点击安装时菜单不请求关闭，停用的智能体不出现',
      scene: '从新会话菜单为可用的智能体选择安装。',
      precondition: 'Claude 可安装，Codex 已停用。另备一台没有可用安装项的模拟主机。',
      action: '点击 Claude 的安装按钮，检查菜单状态，再切换到不支持的主机',
      expected: '菜单未请求关闭，Codex 不出现。没有可用的安装目标时不展示无效按钮。',
      conditions: ['find/menu'],
      scope:
        '只检查菜单组件显示哪些选项、点击后是否请求关闭。真实菜单是否保持可见、安装是否启动，留给普通新建入口验证。'
    },
    async () => {
      await verifyVitestGroup('src/renderer/src/components/agent/AgentInstallOffers.test.tsx', [
        [
          'offers one-click managed install for Claude and Codex without closing the menu, excluding disabled agents'
        ],
        [
          'falls back to chat setup rows when managed runtime is inactive and omits dead rows on SSH/unsupported hosts'
        ]
      ])
      return '点击安装未触发关闭请求，未显示被停用或无效的安装项。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M116-02',
      title: '更新 Cursor 的提示脚本时保留个人命令，删掉的脚本能修复',
      scene: '升级工作台时要沿用用户之前写的自动命令。',
      precondition: '临时 Windows 配置里已有旧版自动命令和用户的个人命令。',
      action: '刷新配置，删除托管脚本再刷新，最后移除托管项',
      expected: '常规目录可直接执行命令。刷新能重建缺失脚本，移除后仍保留个人命令。',
      conditions: ['hooks/cursorUpgrade'],
      scope: '用临时目录核对配置与生成文件，不启动真实模型。'
    },
    async () => {
      await verifyVitestGroup('src/main/cursor/hook-service.test.ts', [
        [
          'Cursor Windows hook command routing',
          'registers direct forward-slash .cmd paths for cmd-safe profiles without PowerShell'
        ],
        [
          'CursorHookService Windows upgrade, refresh, and cleanup',
          'migrates legacy PowerShell hooks on refresh, preserves user hooks, and cleans up on remove'
        ]
      ])
      return '常规路径直接指向命令文件，缺失的脚本已重建，个人命令仍在。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M117-03',
      title: '首次设置 Cursor 时，只有 Windows 默认启用系统证书',
      scene: '首次使用 Cursor，还没有配置过环境变量。',
      precondition: '针对三个操作系统分别提供一份空配置。',
      action: '比较 Windows、macOS 和 Linux 初次生成的配置',
      expected: '只有 Windows 为 Cursor 写入系统证书变量并记录已经设置。',
      conditions: ['ca/default'],
      scope: '只检查初次配置结果，不连接企业网关。'
    },
    async () => {
      await verifyVitestGroup(
        'src/shared/agent-launch/choices/cursor-system-ca-default-env.test.ts',
        [
          ['migrateCursorSystemCaDefaultEnv', 'seeds Cursor when no agent env is configured'],
          ['migrateCursorSystemCaDefaultEnv', 'does not seed outside Windows']
        ]
      )
      return 'Windows 配置含默认变量和设置标记，另两个系统均未写入。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M119-02',
      title: 'Codex 从过长的账号目录迁回短目录，原配置逐字恢复',
      scene: '目录过长时要避免后台服务启动失败，迁回后还要去掉临时设置。',
      precondition: '提供包含模型名和 Windows 换行的配置，以及长短不同和含多字节字符的路径。',
      action: '先按平台长度上限判断，再依次将同一份配置用于长目录和短目录',
      expected: '按字节数决定是否加保护，移回短目录后模型和换行与原文件完全相同。',
      conditions: ['guard/config'],
      scope: '核对长度判断和配置转换，未搬动真实账号或启动智能体。'
    },
    async () => {
      await verifyVitestGroup('src/main/codex/codex-daemon-socket-path-guard.test.ts', [
        [
          'codexDaemonSocketPathExceedsLimit',
          'uses the platform socket limit and measures UTF-8 bytes'
        ],
        [
          'applyCodexDaemonOverride',
          'preserves CRLF and strips the runtime setting before promoting or moving homes'
        ]
      ])
      return '路径按字节判断。转回短路径后，原来的模型、换行和配置内容逐字一致。'
    }
  )
)
