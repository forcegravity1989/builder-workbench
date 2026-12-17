import { afterEach, describe, expect, it, vi } from 'vitest'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getDefaultWorkspaceDir } from '../../../shared/orca-profiles/constants'
import { getDefaultCreateProjectParent } from './default-create-project-parent'
import {
  chooseProjectPickerStart,
  defaultWorkspaceDirOutsideInstall,
  isPathInsideInstallDir,
  relocateWorkspaceSettingsOutOfInstall
} from './install-dir-project-location'

const installDir = 'C:\\Users\\a\\AppData\\Local\\Programs\\Monica'

describe('project locations outside the install directory', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('treats the install directory and its children as the same root', () => {
    expect(isPathInsideInstallDir(installDir, installDir)).toBe(true)
    expect(isPathInsideInstallDir(`${installDir}\\repo`, installDir)).toBe(true)
    expect(isPathInsideInstallDir(`${installDir}-other`, installDir)).toBe(false)
    expect(isPathInsideInstallDir('D:\\builders-workbench\\workspaces', installDir)).toBe(false)
  })

  it('moves a workspace and worktree root out of the install directory', () => {
    vi.stubEnv('WORKBENCH_SHELL', '1')
    vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
    const settings = {
      workspaceDir: installDir,
      hostSettingOverrides: {
        'ssh:server': { defaultWorktreeLocation: installDir },
        local: {
          displayLabel: 'This computer',
          defaultWorktreeLocation: `${installDir}\\worktrees`
        }
      }
    }

    expect(relocateWorkspaceSettingsOutOfInstall(settings, installDir, true)).toBe(true)
    expect(settings.hostSettingOverrides['ssh:server'].defaultWorktreeLocation).toBe(installDir)
    expect(settings.workspaceDir).toBe('D:\\builders-workbench\\workspaces')
    expect(settings.hostSettingOverrides?.local).toEqual({ displayLabel: 'This computer' })
  })

  it('suggests new projects beside the replacement workspace', () => {
    vi.stubEnv('WORKBENCH_SHELL', '1')
    vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: installDir },
        { installDir, windowsDriveReady: true }
      )
    ).toBe('D:\\builders-workbench\\projects')
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: 'E:\\chosen' },
        { installDir, windowsDriveReady: true }
      )
    ).toBe('E:\\chosen')
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: 'D:/builders-workbench/workspaces' },
        { installDir: 'D:/builders-workbench/projects', windowsDriveReady: true }
      )
    ).toBe(join(homedir(), 'orca', 'projects'))
    expect(
      getDefaultCreateProjectParent(
        {},
        { installDir: join(homedir(), 'orca', 'projects'), windowsDriveReady: false }
      )
    ).toBe(join(homedir(), 'Documents', 'monica-projects'))
    expect(defaultWorkspaceDirOutsideInstall(installDir, false)).toBe(
      getDefaultWorkspaceDir(homedir())
    )
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: installDir },
        { installDir, windowsDriveReady: false }
      )
    ).toBe(join(homedir(), 'orca', 'projects'))
  })

  it('opens the folder picker beside an existing project, not inside the install directory', () => {
    const outside = 'D:\\builders-workbench\\projects'
    expect(chooseProjectPickerStart(outside, 'D:\\builders-workbench\\projects', installDir)).toBe(
      outside
    )
    expect(
      chooseProjectPickerStart(
        `${installDir}\\added`,
        'D:\\builders-workbench\\projects',
        installDir
      )
    ).toBe('D:\\builders-workbench\\projects')
    expect(
      chooseProjectPickerStart(undefined, 'D:\\builders-workbench\\projects', installDir)
    ).toBe('D:\\builders-workbench\\projects')
  })
})
