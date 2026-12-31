import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { pointNotes } from '../../support/point-notes'
import {
  desktopShot,
  install,
  photo,
  readProfile,
  seed,
  withProgram
} from '../../support/installed-runtime'

const action = '以应用更新参数启动已校验的新版包，等待进度和自动重启'
test(
  'M006-06 · Windows 当前用户升级显示安装进度，完成后自动打开新版',
  {
    annotation: [
      ...pointNotes('M006', { 'install/progress': action }),
      { type: '环境', description: '隔离安装版' },
      { type: '场景', description: '旧版里已有项目和设置，安装完成后自动返回应用。' },
      {
        type: '前提',
        description:
          '断网的全新 Windows 虚拟机和一次性普通账号，提供递增的两份正式安装包与可信散列。'
      },
      {
        type: '范围',
        description:
          '从安装器接到更新参数开始，核对实际窗口、安装版本和原项目配置。未验证点击、下载、重启前保存或重新打开的草稿。保留新应用供测试机回滚。'
      }
    ]
  },
  async ({ browserName }, info) => {
    expect(browserName).toBe('chromium')
    test.skip(
      process.env.MONICA_E2E_CASE !== 'M006-06' || process.env.MONICA_E2E_INSTALLED !== '1',
      '只允许显式指定隔离安装用例'
    )
    expect(process.platform).toBe('win32')
    expect(
      Object.keys(process.env).filter((key) =>
        /^GIT_|^ORCA_|^WORKBENCH_|^VITE_|^ELECTRON_RUN_AS_NODE$/i.test(key)
      )
    ).toEqual([])
    const runId = randomUUID().replaceAll('-', '')
    await test.step(action, async () => {
      const expected = '显示进度，无需再操作就自动打开原位置的新版 Monica。配置中保留原项目和主题。'
      await info.attach('预期', {
        body: JSON.stringify({ action, expected }),
        contentType: 'application/json'
      })
      const old = await install(runId, 'Old')
      const profile = seed(old, 'workbench')
      const original = await withProgram(old.exe, async (shell) => {
        const state = await readProfile(shell, profile)
        await desktopShot(shell, info, action, '升级前项目')
        return state
      })
      const updated = await install(runId, 'Update')
      expect(updated.exe).toBe(old.exe)
      expect(updated.version).not.toBe(old.version)
      await photo(info, action, path.join(old.root, 'Progress.png'), true)
      await photo(info, action, path.join(old.root, 'Relaunch.png'))
      const disk = JSON.parse(readFileSync(path.join(profile.folder, 'orca-data.json'), 'utf8'))
      expect(disk.settings.theme).toBe(original.theme)
      expect(disk.repos).toHaveLength(1)
      expect(disk.repos[0]).toMatchObject({ id: profile.repo.id, path: profile.repo.path })
      await info.attach('实测', {
        body: `显示进度，未点击确认，${old.version} 自动升级到 ${updated.version}。新进程原路径窗口可见，项目和主题保留。`,
        contentType: 'text/plain'
      })
      await info.attach('已核对条件', {
        body: JSON.stringify({ action, ids: ['M006/install/progress'] }),
        contentType: 'application/json'
      })
    })
  }
)
