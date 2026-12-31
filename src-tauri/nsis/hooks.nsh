; Ensure all running Innote processes and background workers (ASR, captions,
; speaker diarization) are terminated and innote.exe is deleted or renamed out
; of the way before overwriting or removing files.
;
; Important: Do NOT pass /T to taskkill for innote.exe because during an in-app
; auto-update the installer itself is spawned as a child process of the exiting
; innote.exe. /IM "innote.exe" already terminates every Innote GUI and worker
; process (--asr-worker, --caption-stream-worker) without killing the installer.
!macro INNOTE_STOP_AND_WAIT
  ; Clean up any leftover .old binaries from a previous update.
  ClearErrors
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.old"
  Delete "$INSTDIR\${MAINBINARYNAME}.exe.${VERSION}.old"

  ; Clear Read-Only / Hidden / System flags so Delete/Rename never fails on them.
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    SetFileAttributes "$INSTDIR\${MAINBINARYNAME}.exe" NORMAL
  ${EndIf}

  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /F /IM "${MAINBINARYNAME}.exe"'
  Pop $R0
  Pop $R1
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /F /T /IM "sherpa-onnx-offline-speaker-diarization.exe"'
  Pop $R0
  Pop $R1

  ; Retry up to ~8 seconds (32 * 250ms) trying Delete first and falling back to
  ; NTFS Rename (.old / .VERSION.old) for mapped SEC_IMAGE locks (Chrome/VS Code
  ; pattern). Skipped immediately on fresh installs or once the slot is free.
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $R0 0
    ${DoWhile} $R0 < 32
      ${If} $R0 = 4
      ${OrIf} $R0 = 12
        nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /F /IM "${MAINBINARYNAME}.exe"'
        Pop $R1
        Pop $R2
      ${EndIf}

      ClearErrors
      SetFileAttributes "$INSTDIR\${MAINBINARYNAME}.exe" NORMAL
      Delete "$INSTDIR\${MAINBINARYNAME}.exe"
      ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
        ${ExitDo}
      ${EndIf}

      ; After 2 quick delete attempts (500ms), try NTFS Rename out of the way so
      ; mapped/elevated SEC_IMAGE locks don't block installation.
      ${If} $R0 >= 2
        ClearErrors
        Delete "$INSTDIR\${MAINBINARYNAME}.exe.old"
        Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.exe.old"
        ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
          Delete /REBOOTOK "$INSTDIR\${MAINBINARYNAME}.exe.old"
          ${ExitDo}
        ${EndIf}

        ClearErrors
        Delete "$INSTDIR\${MAINBINARYNAME}.exe.${VERSION}.old"
        Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.exe.${VERSION}.old"
        ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
          Delete /REBOOTOK "$INSTDIR\${MAINBINARYNAME}.exe.${VERSION}.old"
          ${ExitDo}
        ${EndIf}
      ${EndIf}

      Sleep 250
      IntOp $R0 $R0 + 1
    ${Loop}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro INNOTE_STOP_AND_WAIT
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro INNOTE_STOP_AND_WAIT
!macroend
