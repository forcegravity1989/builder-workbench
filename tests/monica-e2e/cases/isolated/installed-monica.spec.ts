import {
  claimNewWindow,
  closeWindowByKey
} from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { findPageByWindowKey } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-assertions'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'
import {
  desktopShot,
  inspectWindows,
  install,
  orcaControl,
  photo,
  readProfile,
  seed,
  withProgram,
  type Shell
} from '../../support/installed-runtime'

const first = '检查向导默认位置并改在另一个空目录安装旧版'
const upgrade = '运行新版向导，保留预填目录并安装'
const apps = '在已安装应用搜索 Monica 并核对唯一版本'
const system = '读取新版安装登记、快捷方式和程序图标'
const profile = '重开 Monica 对照原项目、主工作树和主题'
const parallel = '保持 Monica 打开并启动原生 Orca'
const about = '从帮助打开关于并核对正式产品版本'
const hover = '最小化 Monica 后悬停通知图标'
const menu = '右键托盘并选择打开 Monica'
const repair = '准备两处沿用 Orca 标识的链接并重启两次'
const identity = '核对打包程序、主窗口名称与快捷方式使用的安装标识'
const bindings: Record<string, string[]> = {
  [first]: ['M001/guard/default', 'M001/name/package', 'M001/choose/first'],
  [upgrade]: ['M001/choose/upgrade', 'M006/process'],
  [apps]: ['M001/name/apps'],
  [system]: ['M001/name/start', 'M001/name/desktop', 'M001/icon/app', 'M001/icon/setup'],
  [profile]: ['M002/profile/upgrade'],
  [parallel]: ['M002/profile/parallel'],
  [about]: ['M004/identity/about'],
  [hover]: ['M001/tray/hover'],
  [menu]: ['M001/tray/menu'],
  [repair]: ['M236/shortcuts'],
  [identity]: ['M236/identity']
}

test(
  'M001-02 · 从自选目录升级 Monica，找回项目并核对系统入口、托盘和旧快捷方式',
  {
    annotation: [
      ...pointNotes(
        'M001',
        {
          'guard/default': first,
          'name/package': first,
          'choose/first': first,
          'choose/upgrade': upgrade,
          'name/start': system,
          'name/desktop': system,
          'name/apps': apps,
          'icon/app': system,
          'icon/setup': system,
          'tray/hover': hover,
          'tray/menu': menu
        },
        {
          M002: { 'profile/upgrade': profile, 'profile/parallel': parallel },
          M004: { 'identity/about': about },
          M006: { process: upgrade },
          M236: { shortcuts: repair, identity }
        }
      ),
      { type: '环境', description: '隔离安装版' },
      {
        type: '场景',
        description:
          '干净的 Windows 虚拟机中，使用同一测试用户完成首次安装和同范围升级，再从托盘找回原窗。'
      },
      {
        type: '前提',
        description:
          '离线一次性系统，普通本地测试账号，两份已核验的稳定版安装包，另有未启动过的 Orca 对照程序。'
      },
      {
        type: '范围',
        description:
          '当前用户范围。Windows 11 的已安装应用列表与卸载登记分别核对，图标只比对系统提取的单帧。未验证全部缩放比例、副窗口分组或直接读取进程标识。测试机用后整体回滚。'
      }
    ]
  },
  async ({ browserName }, info) => {
    expect(browserName).toBe('chromium')
    test.skip(
      process.env.MONICA_E2E_CASE !== 'M001-02' || process.env.MONICA_E2E_INSTALLED !== '1',
      '需显式指定一次性测试机与安装用例'
    )
    expect(process.platform).toBe('win32')
    expect(
      Object.keys(process.env).filter((key) =>
        /^GIT_|^ORCA_|^WORKBENCH_|^VITE_|^ELECTRON_RUN_AS_NODE$/i.test(key)
      )
    ).toEqual([])
    const runId = randomUUID().replaceAll('-', '')
    const stage = async (action: string, expected: string, read: () => Promise<string>) =>
      test.step(action, async () => {
        await info.attach('预期', {
          body: JSON.stringify({ action, expected }),
          contentType: 'application/json'
        })
        const actual = await read()
        await info.attach('实测', { body: actual, contentType: 'text/plain' })
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids: bindings[action] }),
          contentType: 'application/json'
        })
      })
    let old!: Awaited<ReturnType<typeof install>>
    let next!: typeof old
    let control!: string
    let reference!: Awaited<ReturnType<typeof readProfile>>
    let monica!: Parameters<typeof readProfile>[1]
    await stage(
      first,
      '旧版向导显示 Monica，默认目录末级为 Monica。旧版从自选位置启动，主工作树和深色偏好可以读回。',
      async () => {
        old = await install(runId, 'Old')
        await photo(info, first, path.join(old.root, 'Old.png'))
        await photo(info, first, path.join(old.root, 'Default.png'), true)
        control = await orcaControl()
        monica = seed(old, 'workbench')
        reference = await withProgram(old.exe, (shell) => readProfile(shell, monica))
        return `默认目录末级 ${path.basename(old.initial)}。已在非默认位置启动 ${old.version}，主工作树 ${reference.trees.length} 个，主题 ${reference.theme}。`
      }
    )
    await stage(
      upgrade,
      '新版预填、实际程序与旧版登记目录一致，文件版本升至新版。只关闭目标旧程序，异目录同名对照进程存活。',
      async () => {
        next = await install(runId, 'New')
        expect(next.exe).toBe(old.exe)
        expect(path.relative(next.initial, path.dirname(old.exe))).toBe('')
        expect(existsSync(path.join(old.initial, 'Workbench.exe'))).toBe(false)
        await photo(info, upgrade, path.join(next.root, 'New.png'))
        return `原位置由 ${old.version} 升级至 ${next.version}，默认位置没有第二份程序。目标旧进程已退，异目录同名进程仍在。`
      }
    )
    await stage(
      system,
      '两处 Monica 链接指向新版，卸载登记可见，安装包和程序图标与仓内样图一致。',
      async () => {
        const data = JSON.parse(
          await inspectWindows(
            'monica',
            '-AppPath',
            next.exe,
            '-InstallerPath',
            process.env.MONICA_E2E_NEW_SETUP!
          )
        )
        expect(data.scope).toBe('CurrentUser')
        for (const key of bindings[system]) {
          expect(data[key]).toBeTruthy()
        }
        return `当前用户两处快捷方式和卸载登记均与安装位置相符，程序图标 ${data['M001/icon/app']}，安装包图标 ${data['M001/icon/setup']}。`
      }
    )
    const other = seed(next, 'orca')
    const shortcuts = [
      path.join(next.roaming, 'Microsoft/Windows/Start Menu/Programs/Monica.lnk'),
      path.join(
        next.roaming,
        'Microsoft/Windows/Internet Explorer/Quick Launch/User Pinned/TaskBar/Monica.lnk'
      )
    ]
    const links = ({ app }: Shell) =>
      app.evaluate(({ shell }, paths) => paths.map((p) => shell.readShortcutLink(p)), shortcuts)
    const installerId = 'com.stablyai.workbench.dev'
    await withProgram(next.exe, async (shell) => {
      const { page, app, pid } = shell
      await handleStatusNotice(page)
      await stage(
        profile,
        '新版从原 workbench 配置读取同一项目、主工作树和深色偏好。',
        async () => {
          const current = await readProfile(shell, monica)
          expect(current).toEqual(reference)
          await desktopShot(shell, info, profile)
          return `主工作树和项目编号均未变，主题 ${current.theme}。`
        }
      )
      await stage(
        parallel,
        '两个应用的进程、配置目录和工作树路径各自独立，各自只显示原项目。',
        async () =>
          withProgram(control, async (peer) => {
            expect(peer.pid).not.toBe(pid)
            const separate = await readProfile(peer, other)
            expect(separate.repos[0].path).not.toBe(reference.repos[0].path)
            expect(await readProfile(shell, monica)).toEqual(reference)
            await desktopShot(peer, info, parallel)
            return `两进程各有自己的项目，Orca 主题 ${separate.theme}，Monica 主题 ${reference.theme}。`
          })
      )
      const probe = async (key: string, action: string) => {
        const text = await inspectWindows(
          'native',
          '-RunId',
          runId,
          '-AppPid',
          String(pid),
          '-Stage',
          key,
          '-Version',
          next.version
        )
        await photo(info, action, path.join(next.root, `${key}.png`))
        return text
      }
      await stage(apps, '系统设置内只出现一个 Monica，版本与新安装包相同。', () =>
        probe('Apps', apps)
      )
      await stage(
        about,
        '关于面板显示 Monica 以及与新版程序相同的产品版本，另列 Orca 内核版号。',
        async () => {
          const versions = await page.evaluate(() => window.api.updater.getVersionInfo())
          expect(versions.productVersion).toBe(next.version)
          expect(versions.upstreamVersion).toBeTruthy()
          expect(versions.upstreamVersion).not.toBe(next.version)
          await page.getByRole('button', { name: /^(帮助|Help)$/i }).click()
          const item = page.getByRole('menuitem', { name: /^(关于|About)\s*Monica$/i })
          await expect(item).toBeVisible()
          const [, label] = await Promise.all([item.click(), probe('About', about)])
          return label
        }
      )
      const win = await app.browserWindow(page)
      const windowId = await win.evaluate((w) => w.id)
      await stage(hover, '实际悬停提示显示 Monica。', async () => {
        await win.evaluate((w) => w.minimize())
        await expect.poll(() => win.evaluate((w) => w.isMinimized() || !w.isVisible())).toBe(true)
        return probe('Hover', hover)
      })
      await stage(menu, '通知区菜单明确显示打开 Monica，点后原窗口重新可见。', async () => {
        const text = await probe('Menu', menu)
        await expect.poll(() => win.evaluate((w) => w.isVisible() && !w.isMinimized())).toBe(true)
        expect(await win.evaluate((w) => w.id)).toBe(windowId)
        return `${text}，恢复原窗 ${windowId}。`
      })
      await stage(
        identity,
        '程序显示名和主窗标题为 Monica，项目副窗保留项目名并以 Monica 结尾，安装器快捷方式使用独立安装标识。',
        async () => {
          const name = await app.evaluate(({ app }) => app.getName())
          expect(name).toBe('Monica')
          const title = await win.evaluate((w) => w.getTitle())
          expect(title).toMatch(/^(?:.* — )?Monica$/)
          const id = await app.evaluate(
            ({ shell }, p) => shell.readShortcutLink(p).appUserModelId,
            shortcuts[0]
          )
          expect(id).toBe(installerId)
          await desktopShot(shell, info, identity)
          const key = await claimNewWindow(page, {
            kind: 'project',
            hostId: 'local',
            repoId: monica.repo.id
          })
          try {
            const child = await findPageByWindowKey(app, key)
            const secondary = await app.browserWindow(child)
            await expect
              .poll(() => secondary.evaluate((w) => w.getTitle()))
              .toContain(`${monica.repo.displayName} — Monica`)
            await desktopShot({ ...shell, page: child }, info, identity, '副窗标题')
          } finally {
            await closeWindowByKey(app, key)
          }
          return `显示名 ${name}，主窗口及项目副窗标题以 Monica 结尾，安装标识 ${id}。`
        }
      )
    })
    await stage(
      repair,
      '仅替换两个指向本安装的旧标识，参数、目标和图标不变。再次启动结果一致。',
      async () => {
        mkdirSync(path.dirname(shortcuts[1]), { recursive: true })
        expect(existsSync(shortcuts[1])).toBe(false)
        const original = await withProgram(next.exe, async (shell) => {
          await readProfile(shell, monica)
          return shell.app.evaluate(
            ({ shell }, { files, exe }) =>
              files.map((file, i) => {
                if (
                  !shell.writeShortcutLink(file, i === 0 ? 'update' : 'create', {
                    target: exe,
                    args: `--test-link-${i}`,
                    icon: exe,
                    iconIndex: 0,
                    appUserModelId: 'com.stablyai.orca'
                  })
                ) {
                  throw new Error('未建立旧快捷方式')
                }
                return shell.readShortcutLink(file)
              }),
            { files: shortcuts, exe: next.exe }
          )
        })
        for (const [i, link] of original.entries()) {
          expect(link.appUserModelId).toBe('com.stablyai.orca')
          expect(link.args).toBe(`--test-link-${i}`)
          expect(path.relative(link.target, next.exe)).toBe('')
        }
        for (let i = 0; i < 2; i++) {
          await withProgram(next.exe, async (shell) => {
            await readProfile(shell, monica)
            expect(await links(shell)).toEqual(
              original.map((link) => ({ ...link, appUserModelId: installerId }))
            )
            if (i === 1) {
              await desktopShot(shell, info, repair)
            }
          })
        }
        for (const mode of ['other', 'custom']) {
          const snapshot = await withProgram(next.exe, async (shell) => {
            await readProfile(shell, monica)
            return shell.app.evaluate(
              ({ shell }, { files, target, id }) =>
                files.map((file) => {
                  if (!shell.writeShortcutLink(file, 'update', { target, appUserModelId: id })) {
                    throw new Error('未建立对照链接')
                  }
                  return shell.readShortcutLink(file)
                }),
              {
                files: shortcuts,
                target: mode === 'other' ? control : next.exe,
                id: mode === 'other' ? 'com.stablyai.orca' : 'test.monica.custom'
              }
            )
          })
          for (const item of snapshot) {
            expect(item.appUserModelId).toBe(
              mode === 'other' ? 'com.stablyai.orca' : 'test.monica.custom'
            )
            expect(path.relative(item.target, mode === 'other' ? control : next.exe)).toBe('')
          }
          await withProgram(next.exe, async (shell) => {
            await readProfile(shell, monica)
            expect(await links(shell)).toEqual(snapshot)
          })
        }
        return `其他程序和自定义标识链接未变。两处旧链接均改为 ${installerId}，其余字段与原始读回相同，两轮启动结果一致。`
      }
    )
  }
)
