; Upgrade runs the already-installed uninstaller, which moves every file under $INSTDIR into a
; temp folder and then deletes that temp folder. Projects and worktrees that live in the install
; folder would go with it. This installer moves those directories aside as whole directories
; (one rename, so nested paths are not re-checked against MAX_PATH) before that uninstaller
; starts, and puts them back on the same paths after the new files are in place.
; A real uninstall does not use this: it is the installer's pre-uninstall and post-copy steps.
!include LogicLib.nsh

!define ORCA_INSTALL_USER_KEEP "$INSTDIR.user-keep"
!define ORCA_USER_CONTENT_SCAN_DEPTH 6
!ifndef INSTALL_REGISTRY_KEY
  !define INSTALL_REGISTRY_KEY "Software\${APP_GUID}"
!endif

!ifndef BUILD_UNINSTALLER

Var orcaUserContentWarned

; IN: depth, path (path on top). OUT: 1 when this directory or a descendant has a .git file or directory.
Function orca.DirHasGit
  Exch $R0
  Exch
  Exch $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $R4 0
  IfFileExists "$R0\.git" 0 orca_git_children
    StrCpy $R4 1
    Goto orca_git_finish
  orca_git_children:
    IntCmp $R1 0 orca_git_finish
    ClearErrors
    FindFirst $R2 $R3 "$R0\*.*"
    IfErrors orca_git_finish
    orca_git_scan:
      StrCmp $R3 "" orca_git_scan_done
      StrCmp $R3 "." orca_git_next
      StrCmp $R3 ".." orca_git_next
      StrCmp $R3 ".git" orca_git_next
      StrCmp $R3 "node_modules" orca_git_next
      IfFileExists "$R0\$R3\*.*" 0 orca_git_next
        Push $R0
        Push $R1
        Push $R2
        IntOp $R4 $R1 - 1
        Push $R4
        Push "$R0\$R3"
        Call orca.DirHasGit
        Pop $R4
        Pop $R2
        Pop $R1
        Pop $R0
        IntCmp $R4 1 orca_git_scan_done
      orca_git_next:
        FindNext $R2 $R3
        Goto orca_git_scan
    orca_git_scan_done:
      FindClose $R2
  orca_git_finish:
    StrCpy $R0 $R4
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
FunctionEnd

Function orca.StopBeforeDeletingUserContent
  Call orca.RestoreInstallUserContent
  MessageBox MB_OK|MB_ICONSTOP "Monica stopped setup so it would not delete projects in the install folder.$\nClose programs using those folders, then run setup again.$\n$INSTDIR" /SD IDOK
  SetErrorLevel 2
  Quit
FunctionEnd

; Move git repos and worktrees that sit directly under the install folder out of the old uninstaller's reach.
Function orca.PreserveInstallUserContent
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $R4 0
  IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 orca_preserve_asar
    StrCpy $R4 1
  orca_preserve_asar:
    IfFileExists "$INSTDIR\resources\app.asar" 0 orca_preserve_keep
      StrCpy $R4 1
  orca_preserve_keep:
    IfFileExists "${ORCA_INSTALL_USER_KEEP}\*.*" 0 orca_preserve_registry
      StrCpy $R4 1
  orca_preserve_registry:
    ReadRegStr $R3 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    StrCmp $R3 $INSTDIR orca_preserve_marked
    StrCmp $R3 "$INSTDIR\" orca_preserve_marked
    ReadRegStr $R3 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    StrCmp $R3 $INSTDIR orca_preserve_marked
    StrCmp $R3 "$INSTDIR\" orca_preserve_marked orca_preserve_installed
  orca_preserve_marked:
    StrCpy $R4 1
  orca_preserve_installed:
    StrCmp $R4 0 orca_preserve_done
    ; The install folder itself is the checkout. Moving its children apart would break the repository.
    IfFileExists "$INSTDIR\.git" 0 orca_preserve_scan
      Call orca.StopBeforeDeletingUserContent
    orca_preserve_scan:
      ClearErrors
      FindFirst $R0 $R1 "$INSTDIR\*.*"
      IfErrors orca_preserve_done
      orca_preserve_loop:
        StrCmp $R1 "" orca_preserve_close
        StrCmp $R1 "." orca_preserve_next
        StrCmp $R1 ".." orca_preserve_next
        IfFileExists "$INSTDIR\$R1\*.*" 0 orca_preserve_next
        StrCmp $R1 "resources" orca_preserve_next
        StrCmp $R1 "locales" orca_preserve_next
        StrCmp $R1 "swiftshader" orca_preserve_next
        Push ${ORCA_USER_CONTENT_SCAN_DEPTH}
        Push "$INSTDIR\$R1"
        Call orca.DirHasGit
        Pop $R2
        IntCmp $R2 0 orca_preserve_next
        CreateDirectory "${ORCA_INSTALL_USER_KEEP}"
        ${If} ${FileExists} "${ORCA_INSTALL_USER_KEEP}\$R1"
          ; Keep the previous copy. Restore only moves the plain directory name back.
          System::Call "kernel32::GetTickCount() i .R3"
          CreateDirectory "${ORCA_INSTALL_USER_KEEP}\.orca-kept-$R3"
          ClearErrors
          Rename "${ORCA_INSTALL_USER_KEEP}\$R1" "${ORCA_INSTALL_USER_KEEP}\.orca-kept-$R3\$R1"
        ${EndIf}
        ClearErrors
        Rename "$INSTDIR\$R1" "${ORCA_INSTALL_USER_KEEP}\$R1"
        IfErrors 0 orca_preserve_moved
          FindClose $R0
          Call orca.StopBeforeDeletingUserContent
        orca_preserve_moved:
          DetailPrint "Kept project directory: $R1"
        orca_preserve_next:
          FindNext $R0 $R1
          Goto orca_preserve_loop
      orca_preserve_close:
        FindClose $R0
  orca_preserve_done:
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
FunctionEnd

; Put kept directories back on their original paths. Leave a name in place when the new install already has it.
Function orca.RestoreInstallUserContent
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $R2 0
  IfFileExists "${ORCA_INSTALL_USER_KEEP}\*.*" 0 orca_restore_done
  ClearErrors
  FindFirst $R0 $R1 "${ORCA_INSTALL_USER_KEEP}\*.*"
  IfErrors orca_restore_done
  orca_restore_loop:
    StrCmp $R1 "" orca_restore_close
    StrCmp $R1 "." orca_restore_next
    StrCmp $R1 ".." orca_restore_next
    IfFileExists "${ORCA_INSTALL_USER_KEEP}\$R1\*.*" 0 orca_restore_next
    StrCpy $R3 $R1 11
    StrCmp $R3 ".orca-kept-" orca_restore_kept
    IfFileExists "$INSTDIR\$R1\*.*" orca_restore_kept
    ClearErrors
    Rename "${ORCA_INSTALL_USER_KEEP}\$R1" "$INSTDIR\$R1"
    IfErrors 0 orca_restore_next
    orca_restore_kept:
      StrCpy $R2 1
    orca_restore_next:
      FindNext $R0 $R1
      Goto orca_restore_loop
  orca_restore_close:
    FindClose $R0
    RMDir "${ORCA_INSTALL_USER_KEEP}"
    StrCmp $R2 1 0 orca_restore_done
    StrCmp $orcaUserContentWarned 1 orca_restore_done
    StrCpy $orcaUserContentWarned 1
    MessageBox MB_OK|MB_ICONEXCLAMATION "Some project directories are still in$\n${ORCA_INSTALL_USER_KEEP}$\nSetup left them there instead of replacing a folder that already exists." /SD IDOK
  orca_restore_done:
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
FunctionEnd

!macro customInit
  ${If} ${UAC_IsInnerInstance}
    Call orca.PreserveInstallUserContent
  ${EndIf}
!macroend

Function .onGUIEnd
  Call orca.RestoreInstallUserContent
FunctionEnd

!endif

!macro ORCA_PRESERVE_INSTALL_USER_CONTENT
  !ifndef BUILD_UNINSTALLER
    Call orca.PreserveInstallUserContent
  !endif
!macroend

!macro ORCA_RESTORE_INSTALL_USER_CONTENT
  !ifndef BUILD_UNINSTALLER
    Call orca.RestoreInstallUserContent
  !endif
!macroend
