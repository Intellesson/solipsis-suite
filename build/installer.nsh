; Solipsis Creative Suite - installer customisations.
;
; --- dark theme for the NSIS wizard, to match the app.
; Recolors the Modern UI welcome/finish pages and header band to the app's
; dark background with light text. Native-control pages (directory picker,
; progress) stay system-themed.

!ifdef MUI_BGCOLOR
  !undef MUI_BGCOLOR
!endif
!define MUI_BGCOLOR "16121E"

!ifdef MUI_TEXTCOLOR
  !undef MUI_TEXTCOLOR
!endif
!define MUI_TEXTCOLOR "ECECEF"

; The finish-page "Run Solipsis Creative Suite" checkbox renders its label with the system
; text color (NSIS bug #443: SetCtlColors does not affect checkbox text). MUI's
; built-in SetWindowTheme workaround runs at page-create time and doesn't stick
; here, leaving black-on-dark. We override the finish page (mirroring
; electron-builder's default) and re-apply the fix in a SHOW callback, which runs
; after the control is fully realized.
!macro customFinishPage
  !ifndef HIDE_RUN_AFTER_FINISH
    Function StartApp
      ${if} ${isUpdated}
        StrCpy $1 "--updated"
      ${else}
        StrCpy $1 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    FunctionEnd

    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !endif

  !define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishPageShow
  !insertmacro MUI_PAGE_FINISH

  !ifndef HIDE_RUN_AFTER_FINISH
    Function FinishPageShow
      ; strip the visual theme so SetCtlColors takes effect on the checkbox text
      System::Call 'UXTHEME::SetWindowTheme(p$mui.FinishPage.Run,w" ",w" ")'
      SetCtlColors $mui.FinishPage.Run "ECECEF" "16121E"
    FunctionEnd
  !endif
!macroend

; Uninstalling the Suite asks whether its apps go too, if there are any (test/uninstall.mjs). Only the
; public ones are looked for, each is taken off by its own uninstaller, and one that is open is
; asked to be closed: a silent uninstaller would end it, and its work with it. Never on an update.
!macro findSuiteApp NAME
  StrCpy $R2 0
  StrLen $R5 "${NAME} "
  ${do}
    EnumRegKey $R3 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall" $R2
    ${if} $R3 == ""
      ${exitdo}
    ${endif}
    IntOp $R2 $R2 + 1
    ReadRegStr $R4 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R3" "DisplayName"
    StrCpy $R4 $R4 $R5
    ${if} $R4 == "${NAME} "
      ReadRegStr $R4 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R3" "QuietUninstallString"
      ${if} $R4 != ""
        Push $R4
        Push "${NAME}"
        IntOp $R6 $R6 + 1
      ${endif}
      ${exitdo}
    ${endif}
  ${loop}
!macroend
!macro removeSuiteApps
  StrCpy $R6 0
  !insertmacro findSuiteApp "Solipsis Text"
  !insertmacro findSuiteApp "Solipsis Narrative"
  !insertmacro findSuiteApp "Solipsis Clip"
  !insertmacro findSuiteApp "Solipsis Pen"
  StrCpy $R7 "no"
  ${if} $R6 > 0
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Uninstall all the Solipsis apps as well?$\r$\n$\r$\nYour files and settings are kept." /SD IDNO IDNO +2
    StrCpy $R7 "yes"
  ${endif}
  ${do}
    ${if} $R6 = 0
      ${exitdo}
    ${endif}
    IntOp $R6 $R6 - 1
    Pop $R3
    Pop $R4
    ${if} $R7 == "yes"
      ${do}
        nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq $R3.exe" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"$R3.exe\""`
        Pop $R5
        ${if} $R5 != 0
          DetailPrint "Uninstalling $R3"
          ExecWait '$R4'
          ${exitdo}
        ${endif}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$R3 is open. Close it, then press Retry.$\r$\n$\r$\nCancel keeps it installed." /SD IDCANCEL IDRETRY +2
        ${exitdo}
      ${loop}
    ${endif}
  ${loop}
!macroend
!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro removeSuiteApps
  ${endif}
!macroend
