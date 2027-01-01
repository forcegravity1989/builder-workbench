import { expect, test } from '@playwright/test'
import { hostSnapshotAffirmsEditorContents } from '../../../../src/shared/remote-runtime/session-graph/host-session-snapshot-authority'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M115-02',
      title: '重启后先恢复终端和网页导航，打开的文件和未保存的草稿仍在',
      scene: '连接的电脑分批恢复工作区，起初还没发来完整文件列表。',
      precondition: '本地打开一个文件，另有两份来自配对主机的文件，其中一份已在本机改过。',
      action:
        '恢复上次的工作区，先接收不含文件清单的网页导航、终端和聊天记录，再接收完整清单和主机关闭文件的通知',
      expected:
        '清单到齐前后文件各有一份。主机关闭后，只移除没有本地改动的那份，另一份草稿原文仍在。',
      conditions: ['mirror/partial'],
      scope:
        '复用编辑器恢复检查，核对工作区保存、读回和逐次更新。网页侧核对导航恢复和判断清单是否完整的规则，未恢复真实网页标签或连接两台真机。'
    },
    async () => {
      // Browser-only rebuilds and terminal hydration share the same epoch. Only a full
      // renderer publication can treat a missing mirror as closed.
      const browserOnly = { publicationEpoch: 'headless-hydrated:browser', snapshotVersion: 3 }
      expect(hostSnapshotAffirmsEditorContents(browserOnly)).toBe(false)
      expect(
        hostSnapshotAffirmsEditorContents({
          publicationEpoch: 'renderer:ready',
          snapshotVersion: 4
        })
      ).toBe(true)
      await verifyVitest(
        'src/renderer/src/runtime/web-session-tabs-sync-editor-restart.test.ts',
        'does not echo restored mirrors, and host closure retires only the mirror without a local draft'
      )
      return '既有恢复检查通过。清单不完整时三份文件均保留，主机关闭后还剩本地文件和带原草稿的文件。'
    }
  )
)
