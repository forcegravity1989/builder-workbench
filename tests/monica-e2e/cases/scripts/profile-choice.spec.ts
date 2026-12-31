import { expect, test } from '@playwright/test'
import { chooseProfileStateCopy } from '../../../../src/main/persistence/profile-state/startup/profile-state-startup-recovery-dialog'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M137-01',
      title: '升级时默认选较新的配置，分不清新旧时默认退出',
      scene: '升级后出现两份不同的配置，选择框默认选哪一项？',
      precondition:
        '同一份个人配置有两个不同的副本。用临时文件模拟新旧顺序，另检查缺少保存时间的情况。',
      action: '比较两份配置的保存时间，检查推荐标记和默认按钮',
      expected:
        'JSON 或 SQLite 较新时，只推荐较新的那份并默认选中。时间相同或缺少任一时间时，两份都不推荐，默认退出。',
      conditions: ['recommend/json', 'recommend/sqlite', 'recommend/tie', 'recommend/unknown'],
      scope: '核对传给选择框的选项和默认选择。未打开真实窗口，未验用户选择后的归档与重启。'
    },
    async () => {
      await verifyVitest(
        'src/main/persistence/profile-state/startup/profile-state-live-store-factory.test.ts',
        'live profile state store deferred integrity verification',
        'defaults to the newer divergent copy and quits when the save times cannot be ordered'
      )
      // Returning undefined without offering a choice would also satisfy the existing quit check.
      const time = new Date('2026-01-01T11:00:00Z')
      let prompts = 0
      for (const times of [
        { sqliteSavedAt: time, jsonSavedAt: time },
        { jsonSavedAt: time },
        { sqliteSavedAt: time }
      ]) {
        const before = prompts
        await chooseProfileStateCopy({
          ...times,
          translate: (key) => key,
          showMessageBox: async ({ buttons, defaultId }) => {
            prompts++
            expect(buttons).toEqual([
              'profileState.copyChoice.useCopy',
              'profileState.copyChoice.useCopy',
              'profileState.copyChoice.quitButton'
            ])
            expect(defaultId).toBe(2)
            return { response: 2, checkboxChecked: false }
          }
        })
        expect(prompts - before).toBe(1)
      }
      return `原有检查通过，较新的 JSON 或 SQLite 会被推荐并默认选中。时间相同、缺少 JSON 时间、缺少 SQLite 时间时共收到 ${prompts} 次选择请求，每次都保留两种选择、无推荐，默认退出。`
    }
  )
)
