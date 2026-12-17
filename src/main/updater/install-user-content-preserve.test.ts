import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'

const nsis = (...parts: string[]) =>
  readFileSync(join(process.cwd(), 'config', 'nsis', ...parts), 'utf8').replaceAll('\r\n', '\n')

describe('install-folder project preservation', () => {
  const userContent = nsis('orca-install-user-content.nsh')
  const hooks = nsis('orca-installer-hooks.nsh')
  const processCheck = nsis('orca-process-check.nsh')

  it('moves install-folder git directories aside before the old uninstaller and restores them afterwards', () => {
    expect(hooks).toContain('!include "${__FILEDIR__}\\orca-install-user-content.nsh"')
    expect(processCheck).toContain('!insertmacro ORCA_PRESERVE_INSTALL_USER_CONTENT')
    expect(hooks).toContain('!insertmacro ORCA_RESTORE_INSTALL_USER_CONTENT')
    expect(userContent).toContain('!macro customInit')
    expect(userContent).toContain('${UAC_IsInnerInstance}')
    expect(userContent).toContain('Function .onGUIEnd')
    expect(userContent).toContain('"$INSTDIR\\.git"')
    expect(userContent).toContain('"$R0\\.git"')
    expect(userContent).toContain('Rename "$INSTDIR\\$R1" "${ORCA_INSTALL_USER_KEEP}\\$R1"')
    expect(userContent).toContain('Rename "${ORCA_INSTALL_USER_KEEP}\\$R1" "$INSTDIR\\$R1"')
    expect(userContent).toContain('StrCmp $R1 "resources" orca_preserve_next')
    expect(userContent).toContain('StrCmp $R1 "locales" orca_preserve_next')
    expect(userContent).toContain('Call orca.StopBeforeDeletingUserContent')
    expect(userContent).toContain('SetErrorLevel 2\n  Quit')
    expect(userContent).toContain('StrCpy $R3 $R1 11\n    StrCmp $R3 ".orca-kept-" orca_restore_kept')
    expect(processCheck).toContain(
      'Pop $0\n  ; After this scan has stopped install-directory processes. A directory still in use cannot be renamed aside.\n  !insertmacro ORCA_PRESERVE_INSTALL_USER_CONTENT\n!macroend'
    )
    expect(userContent).toContain(
      '!ifndef BUILD_UNINSTALLER\n    Call orca.PreserveInstallUserContent'
    )
  })
})
