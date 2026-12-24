import { afterEach, describe, expect, it, vi } from 'vitest'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
    expect(isPathInsideInstallDir('D:\\MonicaSpace\\workspaces', installDir)).toBe(false)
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
    expect(settings.workspaceDir).toBe('D:\\MonicaSpace\\workspaces')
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
    ).toBe('D:\\MonicaSpace\\projects')
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: 'E:\\chosen' },
        { installDir, windowsDriveReady: true }
      )
    ).toBe('E:\\chosen')
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: 'D:/MonicaSpace/workspaces' },
        { installDir: 'D:/MonicaSpace/projects', windowsDriveReady: true }
      )
    ).toBe(join(homedir(), 'MonicaSpace', 'projects'))
    expect(
      getDefaultCreateProjectParent(
        {},
        { installDir: join(homedir(), 'MonicaSpace', 'projects'), windowsDriveReady: false }
      )
    ).toBe(join(homedir(), 'Documents', 'MonicaSpace', 'projects'))
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: 'd:/BUILDERS-workbench/workspaces/' },
        { installDir }
      )
    ).toBe('d:\\BUILDERS-workbench\\projects')
    expect(
      getDefaultCreateProjectParent(
        {
          workspaceDir: 'D:/MonicaSpace/workspaces',
          hostSettingOverrides: { local: { defaultWorktreeLocation: 'E:\\team\\workspaces' } }
        },
        { installDir }
      )
    ).toBe('E:\\team\\projects')
    expect(defaultWorkspaceDirOutsideInstall('D:\\Monica', true)).toBe(
      'D:\\MonicaSpace\\workspaces'
    )
    expect(defaultWorkspaceDirOutsideInstall('D:\\MonicaSpace', true)).toBe(
      join(homedir(), 'MonicaSpace', 'workspaces')
    )
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: 'D:/MonicaSpace/workspaces' },
        { installDir: 'D:/MonicaSpace', windowsDriveReady: true }
      )
    ).toBe(join(homedir(), 'MonicaSpace', 'projects'))
    expect(defaultWorkspaceDirOutsideInstall(installDir, false)).toBe(
      join(homedir(), 'MonicaSpace', 'workspaces')
    )
    expect(
      getDefaultCreateProjectParent(
        { workspaceDir: installDir },
        { installDir, windowsDriveReady: false }
      )
    ).toBe(join(homedir(), 'MonicaSpace', 'projects'))
  })

  it('opens the folder picker beside an existing project, not inside the install directory', () => {
    const outside = 'D:\\MonicaSpace\\projects'
    expect(chooseProjectPickerStart(outside, 'D:\\MonicaSpace\\projects', installDir)).toBe(outside)
    expect(
      chooseProjectPickerStart(`${installDir}\\added`, 'D:\\MonicaSpace\\projects', installDir)
    ).toBe('D:\\MonicaSpace\\projects')
    expect(chooseProjectPickerStart(undefined, 'D:\\MonicaSpace\\projects', installDir)).toBe(
      'D:\\MonicaSpace\\projects'
    )
  })
})
