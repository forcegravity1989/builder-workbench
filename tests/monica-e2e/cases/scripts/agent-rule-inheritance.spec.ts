import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest, verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M711837111510496608216187384063-01',
      title: '助手派工只带自己的规则，保留原题并在回执标明来源',
      scene: '两位助手给执行者派相同任务，各自在 WORKER.md 写有不同的要求。',
      precondition: '临时助手目录，另备空白、缺失、超长中文规则和已有标记的说明。',
      action: '分别准备派工说明，对照原任务、规则出现次数、来源与字节数，再检查三种回执格式',
      expected:
        '规则不串用、不重复，原题和正文保留。没有继承时回执不显示来源，超长规则截断无乱码，简短回执标明截断。',
      conditions: ['rules/inject', 'rules/skip', 'rules/limit', 'rules/receipt'],
      scope:
        '调用派工参数处理和回执格式化逻辑。截断检查使用较小上限，未核对实际进程投递、跨机回执或符号链接。'
    },
    async () => {
      test.setTimeout(150000)
      const suite = 'bot WORKER.md inheritance'
      await test.step('核对发起助手、原题、重复标记、无规则和超长内容', async () => {
        await verifyVitestGroup(
          'src/main/runtime/rpc/methods/orchestration/worker/start/bot-worker-rules.test.ts',
          [
            ...['antigravity', 'claude', 'codex', 'grok'].map((agent): [string, string] => [
              suite,
              `injects initiating bot WORKER.md for ${agent} workers, preserves taskTitle, and attaches white-box receipt`
            ]),
            [suite, 'isolates WORKER.md across different bots without cross-contamination'],
            [
              suite,
              'keeps zero-change fallback when WORKER.md is missing, empty, or caller is not a bot'
            ],
            [
              suite,
              'is idempotent and skips duplicate injection when spec already contains the marker'
            ],
            [
              suite,
              'blocks traversal paths, symlink escapes, and safely truncates oversized UTF-8 WORKER.md'
            ]
          ]
        )
      })
      await test.step('核对结构化字段、简短回执和完整回执', async () => {
        await verifyVitest(
          'src/cli/orchestration/workers/worker-start-agent-view.test.ts',
          'worker-start CLI warning rendering',
          'renders inheritedRules in JSON fields, default text, and --full output, and omits when absent'
        )
      })
      return '四种执行者的派工说明均保留原题和正文。两位助手来源独立，越界目录名被拒，已有标记未重复追加。中文截断无乱码。三种回执区分是否继承，简短回执标明截断。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M167189197060784188713729121260-01',
      title: '托管 Codex 反复同步后个人命令不丢不重复，已关闭的钩子保持关闭',
      scene: '用户先只在 config.toml 写钩子，再对照同时维护 hooks.json 和明确禁用的配置。',
      precondition:
        '隔离用户与托管目录，准备工具调用前和停止时的命令，另有信任记录、未知表和多行文本。',
      action: '分别单独镜像、连续刷新和重复安装，按事件读回命令与原文件，再检查关闭后的两种写入',
      expected:
        '未归并前保留内联命令，归并后每个事件的各条命令只留一份。其他配置和原文件不变，关闭后不启用也不补入个人命令。',
      conditions: [
        'hooks/mirror',
        'hooks/refresh',
        'hooks/merge',
        'hooks/preserve',
        'hooks/disabled'
      ],
      scope: '核对配置读写、禁用开关识别与临时文件内容。未启动 Codex 或统计命令实际执行次数。'
    },
    async () => {
      const suite = 'config-toml-inline-hooks'
      await verifyVitestGroup(
        'src/main/codex/configuration/toml/config-toml-inline-hooks.test.ts',
        [
          [
            suite,
            'preserves pure single-file config.toml hooks when runtime hooks.json is absent during standalone mirror'
          ],
          [
            suite,
            'extracts and preserves pure config.toml inline hooks across consecutive refresh passes when system hooks.json is absent'
          ],
          [
            suite,
            'consolidates dual-representation hooks into hooks.json and stays single-representation across repeated syncs'
          ],
          [
            suite,
            'strips only allowed [[hooks.<Event>]] array tables while preserving plain [hooks.*] tables, unknown arrays, comments, and multiline strings'
          ],
          [
            suite,
            'detects [features].hooks = false across table, dotted, and legacy codex_hooks spellings'
          ],
          [
            suite,
            'respects [features].hooks = false in both install and refresh without backfilling or enabling hooks'
          ]
        ]
      )
      return '单独镜像保留命令，两轮刷新或安装后按事件各有一份。未知表、注释、多行文本、信任记录和原始 TOML 保留。新旧写法均可识别，显式关闭后安装和刷新没有打开开关或回填内联命令。'
    }
  )
)
