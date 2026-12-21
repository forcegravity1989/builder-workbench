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
