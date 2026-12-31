; Ensure all running Innote processes and background workers (ASR, captions,
; speaker diarization) are terminated and Windows releases the file lock on
; innote.exe before overwriting or removing files.
!macro INNOTE_STOP_AND_WAIT
  nsExec::ExecToStack 'taskkill /F /T /IM "${MAINBINARYNAME}.exe"'
  Pop $R0
  Pop $R1
  nsExec::ExecToStack 'taskkill /F /T /IM "sherpa-onnx-offline-speaker-diarization.exe"'
  Pop $R0
  Pop $R1

  ; Wait up to ~6 seconds for Windows / antivirus to release the executable lock
  ; on existing installs (skipped immediately on fresh installs).
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $R0 0
    ${DoWhile} $R0 < 24
      ${If} $R0 = 8
        nsExec::ExecToStack 'taskkill /F /T /IM "${MAINBINARYNAME}.exe"'
        Pop $R1
        Pop $R2
      ${EndIf}
      ClearErrors
      Delete "$INSTDIR\${MAINBINARYNAME}.exe"
      ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
        ${ExitDo}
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
