; electron-builder derives APP_FILENAME from the executable. Only the installer
; should use the display name for new directories, never the uninstaller.
!ifndef BUILD_UNINSTALLER
!ifdef allowToChangeInstallationDirectory
!if "${PRODUCT_NAME}" == "Monica"
  !define /redef APP_FILENAME "Monica"

  ; assistedInstaller.nsh appends APP_FILENAME again on leaving the directory
  ; page. Existing installations and explicit /D targets are already complete.
  !macro customPageAfterChangeDir
    !define /redef MUI_PAGE_CUSTOMFUNCTION_PRE monicaInstFilesPre
    Function monicaInstFilesPre
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == $INSTDIR
      ${OrIf} $0 == "$INSTDIR\"
        Return
      ${EndIf}
      !insertmacro GetDParameter $0
      ${If} $0 == $INSTDIR
      ${OrIf} $0 == "$INSTDIR\"
        Return
      ${EndIf}
      ; The upstream substring test also matches parents like MonicaTools.
      ; Check the final component and avoid a second separator at a drive root.
      ${GetFileName} "$INSTDIR" $0
      ${If} $0 != "${APP_FILENAME}"
        StrCpy $0 $INSTDIR 1 -1
        ${If} $0 == "\"
          StrCpy $INSTDIR "$INSTDIR${APP_FILENAME}"
        ${Else}
          StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
        ${EndIf}
      ${EndIf}
      Call instFilesPre
    FunctionEnd

    ; This section runs before electron-builder's install section, including
    ; silent and elevated installs. The uninstaller removes the entire root.
    Section "-MonicaDirectoryCheck"
      ; InstallLocation can outlive an uninstall. Only accept the command
      ; written by installer.nsh for this product, root and install scope.
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == $INSTDIR
      ${OrIf} $0 == "$INSTDIR\"
      ${OrIf} "$0\" == $INSTDIR
        ReadRegStr $1 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
        !ifdef UNINSTALL_REGISTRY_KEY_2
          ${If} $1 == ""
            ReadRegStr $1 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
          ${EndIf}
        !endif
        StrCpy $2 "/currentuser"
        ${If} $installMode == "all"
          StrCpy $2 "/allusers"
        ${EndIf}
        StrCpy $3 $0 1 -1
        ${If} $3 == "\"
          StrCpy $0 $0 -1
        ${EndIf}
        ${If} $1 == '"$0\${UNINSTALL_FILENAME}" $2'
          ClearErrors
          GetDLLVersion "$0\${APP_EXECUTABLE_FILENAME}" $2 $3
          IfErrors monicaCheckEmpty
          GetDLLVersion "$0\${UNINSTALL_FILENAME}" $2 $3
          IfErrors 0 monicaDirectoryReady
        ${EndIf}
      ${EndIf}
      monicaCheckEmpty:
      ; Elevated setup can already have moved every project out of an
      ; old root. That temporary state must not count as a fresh folder.
      ${If} $orcaMoves != ""
        ${If} $INSTDIR == $orcaMachineRoot
        ${OrIf} $INSTDIR == "$orcaMachineRoot\"
        ${OrIf} $INSTDIR == $orcaUserRoot
        ${OrIf} $INSTDIR == "$orcaUserRoot\"
          Goto monicaDirectoryUnsafe
        ${EndIf}
      ${EndIf}
      ClearErrors
      System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .r0 ?e'
      Pop $1
      ${If} $0 == -1
      ${AndIf} $1 == 2
        Goto monicaDirectoryReady
      ${EndIf}
      ${If} $0 == -1
      ${AndIf} $1 == 3
        Goto monicaDirectoryReady
      ${EndIf}
      System::Call 'shlwapi::PathIsDirectoryEmptyW(w "$INSTDIR") i .r0'
      StrCmp $0 1 monicaDirectoryReady
      monicaDirectoryUnsafe:
      Call orca.RestoreInstallUserContent
      MessageBox MB_OK|MB_ICONSTOP "Monica needs an empty installation folder. Please restart setup and choose an empty folder outside your projects.$\r$\n$INSTDIR" /SD IDOK
      SetErrorLevel 2
      Quit
      monicaDirectoryReady:
    SectionEnd
  !macroend
!endif
!endif
!endif
