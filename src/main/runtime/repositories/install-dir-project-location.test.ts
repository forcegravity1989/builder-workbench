import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDefaultCreateProjectParent } from './default-create-project-parent'
import {
  chooseProjectPickerStart,
  defaultWorkspaceDirOutsideInstall,
  shouldAvoidInstallPath,
  relocateWorkspaceSettingsOutOfInstall
} from './install-dir-project-location'

const installDir = 'C:\\Users\\a\\AppData\\Local\\Programs\\Monica'

describe('project locations outside the install directory', () => {
  // Synthetic drives in these policy tests need not be mounted on the runner.
  beforeEach(() => {
    vi.spyOn(realpathSync, 'native').mockImplementation((path) => String(path))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('treats the install directory and its children as the same root', () => {
    expect(shouldAvoidInstallPath(installDir, installDir)).toBe(true)
    expect(shouldAvoidInstallPath(`${installDir}\\repo`, installDir)).toBe(true)
    expect(shouldAvoidInstallPath(`${installDir}-other`, installDir)).toBe(false)
    expect(shouldAvoidInstallPath('D:\\MonicaSpace\\workspaces', installDir)).toBe(false)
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
    // With no D: drive, the normal home fallback may itself belong to the installer.
    expect(defaultWorkspaceDirOutsideInstall(join(homedir(), 'MonicaSpace'), false)).toBe(
      join(homedir(), 'Documents', 'MonicaSpace', 'workspaces')
    )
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

it.runIf(process.platform === 'win32')(
  'avoids junctions into the installation even for missing descendants',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'monica-junction-'))
    try {
      vi.stubEnv('WORKBENCH_SHELL', '1')
      vi.stubEnv('ORCA_PRODUCT_NAME', 'Workbench')
      const root = join(dir, 'Monica')
      const alias = join(dir, 'installed')
      const projects = join(dir, 'projects')
      const workspaceDir = join(dir, 'workspaces')
      mkdirSync(join(root, 'resources'), { recursive: true })
      symlinkSync(root, alias, 'junction')
      symlinkSync(join(root, 'resources'), projects, 'junction')
      expect(shouldAvoidInstallPath(projects, alias)).toBe(true)
      expect(shouldAvoidInstallPath(join(projects, 'missing', 'repo'), alias)).toBe(true)
      expect(shouldAvoidInstallPath(join(dir, 'MonicaSpace', 'projects'), alias)).toBe(false)
      expect(getDefaultCreateProjectParent({ workspaceDir }, { installDir: alias })).not.toBe(
        projects
      )
      const settings = { workspaceDir: join(projects, 'missing') }
      expect(relocateWorkspaceSettingsOutOfInstall(settings, alias, false)).toBe(true)
      symlinkSync(join(dir, 'missing'), join(dir, 'broken'), 'junction')
      const offline = { workspaceDir: join(dir, 'broken', 'repo') }
      expect(shouldAvoidInstallPath(offline.workspaceDir, alias)).toBe(true)
      expect(relocateWorkspaceSettingsOutOfInstall(offline, alias)).toBe(false)
    } finally {
      vi.unstubAllEnvs()
      rmSync(dir, { recursive: true, force: true })
    }
  }
)
