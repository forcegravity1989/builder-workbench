import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const compiler =
  process.env.MAKENSIS ??
  join(process.env.LOCALAPPDATA ?? '', 'electron-builder/Cache/nsis/nsis-3.0.4.1/Bin/makensis.exe')

it.runIf(process.platform === 'win32' && existsSync(compiler))(
  'protects the registered old installation and restores only this upgrade’s moves',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'bw-upgrade-'))
    const old = join(dir, 'old')
    const deep = join(old, 'workspace/1/2/3/4/5/6/7')
    const key = `Software\\${dir.split('\\').at(-1)}`
    // Use the same registry fallback helpers and include order as installer.nsi.
    const util = readFileSync(
      'node_modules/app-builder-lib/templates/nsis/include/installUtil.nsh',
      'utf8'
    )
    const helpers = util.slice(
      util.indexOf('Function GetInQuotes'),
      util.indexOf('Var /GLOBAL isTry')
    )
    try {
      mkdirSync(deep, { recursive: true })
      mkdirSync(join(old, 'notes'))
      writeFileSync(join(old, 'notes/draft.md'), 'unsaved project')
      writeFileSync(join(deep, '.git'), 'gitdir: elsewhere')
      mkdirSync(join(old, 'repo/.git'), { recursive: true })
      mkdirSync(join(dir, 'old.user-keep/unrelated'), { recursive: true })
      mkdirSync(join(old, 'resources/.git'), { recursive: true })
      writeFileSync(
        join(dir, 'probe.nsi'),
        String.raw`Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "probe"
LangString uninstallFailed 1033 "Failed"
OutFile "probe.exe"
!define APP_GUID "probe"
!define PRODUCT_FILENAME "Probe"
!include "${join(process.cwd(), 'config/nsis/orca-installer-hooks.nsh')}"
!define APP_EXECUTABLE_FILENAME "Probe.exe"
!define INSTALL_REGISTRY_KEY "${key}"
!define UNINSTALL_REGISTRY_KEY "${key}"
!define UAC_IsInnerInstance '0 == 1'
Var installMode
${helpers}
!insertmacro customHeader
Section
  StrCpy $installMode "CurrentUser"
  StrCpy $INSTDIR "$EXEDIR\new"
  WriteRegStr HKCU "${key}" UninstallString '"$EXEDIR\old\uninstall.exe"'
  !insertmacro ORCA_PRESERVE_INSTALL_USER_CONTENT
  IfFileExists "$EXEDIR\old\notes" failed
  IfFileExists "$EXEDIR\old\repo" failed
  IfFileExists "$EXEDIR\old\workspace" failed
  IfFileExists "$EXEDIR\old\resources\.git" 0 failed
  IfFileExists "$EXEDIR\interrupt" 0 normal
    ClearErrors
    StrCpy $R0 1
    !insertmacro customUnInstallCheck
normal:
  IfFileExists "$EXEDIR\conflict" 0 +2
    CreateDirectory "$EXEDIR\old\repo"
  !insertmacro ORCA_RESTORE_INSTALL_USER_CONTENT
  Goto done
failed:
  SetErrorLevel 9
done:
SectionEnd`
      )
      const build = spawnSync(compiler, ['/WX', 'probe.nsi'], { cwd: dir, encoding: 'utf8' })
      expect(build.status, build.stdout + build.stderr).toBe(0)
      const run = () => spawnSync(join(dir, 'probe.exe'), [], { cwd: dir, timeout: 10000 }).status
      writeFileSync(join(dir, 'interrupt'), '')
      expect(run()).toBe(2)
      expect(existsSync(join(old, 'repo/.git'))).toBe(true)
      rmSync(join(dir, 'interrupt'))
      expect(run()).toBe(0)
      expect(existsSync(join(old, 'repo/.git'))).toBe(true)
      writeFileSync(join(dir, 'conflict'), '')
      expect(run()).toBe(2)
      expect(readFileSync(join(old, 'notes/draft.md'), 'utf8')).toBe('unsaved project')
      expect(readFileSync(join(deep, '.git'), 'utf8')).toBe('gitdir: elsewhere')
      expect(readdirSync(join(old, 'repo'))).toEqual([])
      expect(readdirSync(join(dir, 'old.user-keep'))).toEqual(['unrelated'])
      const backup = readdirSync(dir).find((name) => name.startsWith('old.user-keep-'))
      expect(readdirSync(join(dir, backup!, 'repo'))).toEqual(['.git'])
      expect(readFileSync(join(dir, backup!, 'RECOVERY.txt'), 'utf16le')).toContain(
        join(old, 'repo')
      )
      mkdirSync(join(old, '.git'))
      expect(run()).toBe(2)
      expect(existsSync(join(deep, '.git'))).toBe(true)
    } finally {
      spawnSync('reg.exe', ['delete', `HKCU\\${key}`, '/f', '/reg:32'])
      rmSync(dir, { recursive: true, force: true, maxRetries: 6 })
    }
  },
  30000
)

it.runIf(process.platform === 'win32' && existsSync(compiler))(
  'M001/guard rejects a silent install over a project even with a stale InstallLocation',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'bw-directory-'))
    const target = join(dir, 'target')
    const key = `Software\\${dir.split('\\').at(-1)}`
    try {
      mkdirSync(target)
      writeFileSync(
        join(dir, 'guard.nsi'),
        String.raw`Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "directory probe"
OutFile "guard.exe"
!include LogicLib.nsh
!include FileFunc.nsh
!define PRODUCT_NAME "Monica"
!define APP_FILENAME "Probe"
!define APP_EXECUTABLE_FILENAME "Probe.exe"
!define UNINSTALL_FILENAME "RemoveProbe.exe"
!define INSTALL_REGISTRY_KEY "${key}"
!define UNINSTALL_REGISTRY_KEY "${key}"
!define allowToChangeInstallationDirectory
Var installMode
Var orcaMoves
Var orcaMachineRoot
Var orcaUserRoot

; Silent mode skips the directory page, and the probe never stages user files.
!macro GetDParameter outVar
!macroend
Function instFilesPre
FunctionEnd
Function orca.RestoreInstallUserContent
FunctionEnd
!include "${join(process.cwd(), 'config/nsis/monica-install-directory.nsh')}"
!insertmacro customPageAfterChangeDir
Page instfiles monicaInstFilesPre

Function .onInit
  SetShellVarContext current
  StrCpy $installMode "CurrentUser"
  StrCpy $orcaMoves ""
  StrCpy $orcaMachineRoot ""
  StrCpy $orcaUserRoot ""
  StrCmp $INSTDIR "$EXEDIR\target" 0 failed
  IfFileExists "$EXEDIR\stale" 0 done
  ClearErrors
  WriteRegStr HKCU "${key}" InstallLocation "$INSTDIR"
  IfErrors failed
  ReadRegStr $0 SHELL_CONTEXT "${key}" InstallLocation
  StrCmp $0 $INSTDIR done
failed:
  SetErrorLevel 9
  Quit
done:
FunctionEnd

; A distinct exit code proves the section after the real guard was reached.
Section
  SetErrorLevel 17
SectionEnd`
      )
      const build = spawnSync(compiler, ['/WX', 'guard.nsi'], { cwd: dir, encoding: 'utf8' })
      expect(build.status, build.stdout + build.stderr).toBe(0)
      // NSIS requires /D to be the final argument, without quotes even when TEMP contains spaces.
      const run = () =>
        spawnSync(join(dir, 'guard.exe'), [`/D=${target}`], {
          cwd: dir,
          windowsVerbatimArguments: true,
          timeout: 10000
        }).status
      expect(run()).toBe(17)
      expect(readdirSync(target)).toEqual([])
      mkdirSync(join(target, '.git'))
      const head = join(target, '.git/HEAD')
      writeFileSync(head, 'ref: refs/heads/main')
      const rejectProject = () => {
        expect(run()).toBe(2)
        expect(readdirSync(target)).toEqual(['.git'])
        expect(readFileSync(head, 'utf8')).toBe('ref: refs/heads/main')
      }
      rejectProject()
      const probeKey = `HKCU\\${key}`
      expect(spawnSync('reg.exe', ['query', probeKey, '/reg:32']).status).toBe(1)
      writeFileSync(join(dir, 'stale'), '')
      try {
        rejectProject()
      } finally {
        expect(spawnSync('reg.exe', ['delete', probeKey, '/f', '/reg:32']).status).toBe(0)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 6 })
    }
  },
  45000
)
