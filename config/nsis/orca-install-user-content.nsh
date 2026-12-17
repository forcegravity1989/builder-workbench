; Only the installer protects projects before electron-builder runs the old uninstaller.
!include LogicLib.nsh
!ifndef BUILD_UNINSTALLER
Var orcaMachineRoot
Var orcaUserRoot
Var orcaRoot
Var orcaKeep
Var orcaMoves

; Keep the list private to this process. Each node holds the previous node, root,
; unique sibling folder and child name. Never enumerate or adopt stale backups.
Function orca.RestoreInstallUserContent
  System::Store "s"
  StrCpy $6 0
  ${While} $orcaMoves != ""
    ${If} $orcaMoves == 0
      ${Break}
    ${EndIf}
    StrCpy $0 $orcaMoves
    System::Call '*$0(p .r1, &w260 .r2, &w260 .r3, &w260 .r4)'
    System::Free $0
    StrCpy $orcaMoves $1
    CreateDirectory "$2"
    System::Call 'kernel32::MoveFileW(w "$3\$4", w "$2\$4") i .r5'
    ${If} $5 == 0
      StrCpy $6 1
      ; Leave recovery instructions alongside the projects even on silent installs.
      FileOpen $7 "$3\RECOVERY.txt" a
      FileSeek $7 0 END
      FileWriteUTF16LE /BOM $7 "Monica could not restore $3\$4 to $2\$4. Compare both folders before moving your files.$\r$\n"
      FileClose $7
      DetailPrint "Project left in $3\$4"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Monica could not restore $2\$4. Your project is still in $3\$4." /SD IDOK
    ${Else}
      RMDir "$3"
    ${EndIf}
  ${EndWhile}
  ${If} $6 != 0
    SetErrorLevel 2
    Quit
  ${EndIf}
  System::Store "l"
  ClearErrors
FunctionEnd

Function orca.StopBeforeDeletingUserContent
  Call orca.RestoreInstallUserContent
  MessageBox MB_OK|MB_ICONSTOP "Monica stopped setup because it could not safely protect projects in the old install folder. Check permissions and close programs using that folder.$\n$orcaRoot" /SD IDOK
  SetErrorLevel 2
  Quit
FunctionEnd

; $3 is a first-level name. Reserve the sibling atomically, on the same volume.
Function orca.KeepChild
  System::Store "s"
  ${If} $orcaKeep == ""
    System::Call 'ole32::CoCreateGuid(g .r4) i .r5'
    StrCmp $5 0 0 unsafe
    StrCpy $orcaKeep "$orcaRoot.user-keep-$4"
    System::Call 'kernel32::CreateDirectoryW(w "$orcaKeep", p 0) i .r5'
    StrCmp $5 0 unsafe
  ${EndIf}
  StrLen $5 "$orcaKeep\$3"
  IntCmp $5 260 unsafe 0 unsafe
  StrCpy $6 $orcaMoves
  System::Call '*(p r6, &w260 "$orcaRoot", &w260 "$orcaKeep", &w260 r3) p .r7'
  StrCmp $7 0 unsafe
  System::Call 'kernel32::MoveFileW(w "$orcaRoot\$3", w "$orcaKeep\$3") i .r5'
  StrCmp $5 0 unsafe
  StrCpy $orcaMoves $7
  System::Store "l"
  Return
unsafe:
  Call orca.StopBeforeDeletingUserContent
FunctionEnd

; Folder projects need no Git marker. Move first-level directories intact
; without traversing junctions or relying on a maximum repository depth.
Function orca.Scan
  System::Alloc 592 ; WIN32_FIND_DATAW
  Pop $2
  StrCmp $2 0 unsafe
  System::Call 'kernel32::FindFirstFileW(w "$0\*", p r2) p .r4'
  StrCmp $4 -1 unsafe
loop:
  System::Call '*$2(i .r5)'
  IntOp $8 $2 + 44 ; WIN32_FIND_DATAW.cFileName
  System::Call '*$8(&w260 .r3)'
  StrCmp $3 "." next
  StrCmp $3 ".." next
  StrCmp $3 ".git" unsafe
  IntOp $6 $5 & 0x10
  StrCmp $6 0 next
  StrCmp $3 "resources" next
  StrCmp $3 "locales" next
  StrCmp $3 "swiftshader" next
  Call orca.KeepChild
next:
  System::Call 'kernel32::FindNextFileW(p r4, p r2) i .r5 ?e'
  Pop $6
  StrCmp $5 0 0 loop
  StrCmp $6 18 done unsafe
done:
  System::Call 'kernel32::FindClose(p r4)'
  System::Free $2
  Return
unsafe:
  Call orca.StopBeforeDeletingUserContent
FunctionEnd

Function orca.ProtectRoot
  StrCmp $orcaRoot "" done
  StrCpy $0 $orcaRoot
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r1 ?e'
  Pop $2
  ${If} $1 == -1
    StrCmp $2 2 done
    StrCmp $2 3 done
    Call orca.StopBeforeDeletingUserContent
  ${EndIf}
  IntOp $1 $1 & 0x410
  StrCmp $1 16 +2
    Call orca.StopBeforeDeletingUserContent
  StrCpy $orcaKeep ""
  Call orca.Scan
done:
FunctionEnd

; Mirror installUtil.nsh, including legacy uninstall keys and quoted paths.
!macro ORCA_OLD_ROOT HIVE OUT
  ReadRegStr $0 ${HIVE} "${UNINSTALL_REGISTRY_KEY}" UninstallString
  !ifdef UNINSTALL_REGISTRY_KEY_2
    ${If} $0 == ""
      ReadRegStr $0 ${HIVE} "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
    ${EndIf}
  !endif
  ${If} $0 != ""
    ReadRegStr ${OUT} ${HIVE} "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} ${OUT} == ""
      Push $0
      Call GetInQuotes
      Call GetFileParent
      Pop ${OUT}
    ${EndIf}
    StrLen $1 ${OUT}
    ${If} $1 <= 3
    ${OrIf} $1 >= 258
      Call orca.StopBeforeDeletingUserContent
    ${EndIf}
    GetFullPathName ${OUT} "${OUT}"
    StrCpy $1 ${OUT} 1 -1
    ${If} $1 == "\"
      StrCpy ${OUT} ${OUT} -1
    ${EndIf}
    StrLen $1 ${OUT}
    ${If} $1 < 4
      Call orca.StopBeforeDeletingUserContent
    ${EndIf}
  ${EndIf}
!macroend

!macro customHeader
Function orca.PreserveInstallUserContent
  System::Store "s"
  ${If} $installMode == "all"
  ${OrIf} ${UAC_IsInnerInstance}
    !insertmacro ORCA_OLD_ROOT HKLM $orcaMachineRoot
  ${EndIf}
  !insertmacro ORCA_OLD_ROOT HKCU $orcaUserRoot
  ${If} $orcaMachineRoot != ""
  ${AndIf} $orcaUserRoot != ""
    ${If} $orcaMachineRoot == $orcaUserRoot
      StrCpy $orcaUserRoot ""
    ${Else}
      ; A nested backup would be deleted by the other uninstaller.
      StrLen $0 "$orcaMachineRoot\"
      StrCpy $1 "$orcaUserRoot\" $0
      StrLen $0 "$orcaUserRoot\"
      StrCpy $2 "$orcaMachineRoot\" $0
      ${If} $1 == "$orcaMachineRoot\"
      ${OrIf} $2 == "$orcaUserRoot\"
        Call orca.StopBeforeDeletingUserContent
      ${EndIf}
    ${EndIf}
  ${EndIf}
  StrCpy $orcaRoot $orcaMachineRoot
  Call orca.ProtectRoot
  StrCpy $orcaRoot $orcaUserRoot
  Call orca.ProtectRoot
  System::Store "l"
  ClearErrors
FunctionEnd
!macroend

!macro customInit
  ${If} ${UAC_IsInnerInstance}
    Call orca.PreserveInstallUserContent
  ${EndIf}
!macroend

; Silent Quit skips .onGUIEnd. Mirror handleUninstallResult and roll back
; explicitly before quitting when the old uninstaller reports a failure.
!macro customUnInstallCheck
  ${If} ${Errors}
    DetailPrint "Could not launch the old uninstaller."
  ${ElseIf} $R0 != 0
    Call orca.RestoreInstallUserContent
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro customUnInstallCheck
!macroend

Function .onGUIEnd
  Call orca.RestoreInstallUserContent
FunctionEnd

Function .onInstFailed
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
