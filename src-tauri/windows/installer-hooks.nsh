!define SHELLX_APP_PATH "Software\Microsoft\Windows\CurrentVersion\App Paths\ShellX.exe"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${SHELLX_APP_PATH}" "" "$INSTDIR\${MAINBINARYNAME}.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Push $0
  ReadRegStr $0 SHCTX "${SHELLX_APP_PATH}" ""
  ${If} $0 == "$INSTDIR\${MAINBINARYNAME}.exe"
    DeleteRegValue SHCTX "${SHELLX_APP_PATH}" ""
    DeleteRegKey /ifempty SHCTX "${SHELLX_APP_PATH}"
  ${EndIf}
  Pop $0
!macroend
