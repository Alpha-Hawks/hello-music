!macro NSIS_HOOK_POSTINSTALL
  ; Register the Chrome Native Messaging host (`com.hellomusic.desktop`) for the current Windows user.
  IfFileExists "$INSTDIR\hellomusic-native-host.exe" 0 +2
    nsExec::ExecToLog '"$INSTDIR\hellomusic-native-host.exe" --register pkddffeebcmhhanjcigilehaeonkkfih'

  ; Create Desktop shortcut on install if not already present.
  CreateShortCut "$DESKTOP\Hello Music.lnk" "$INSTDIR\hello-music.exe" "" "$INSTDIR\hello-music.exe" 0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; During a normal app update ($UpdateMode == 1), preserve Native Messaging registration and user preferences.
  ${If} $UpdateMode != 1
    IfFileExists "$INSTDIR\hellomusic-native-host.exe" 0 +2
      nsExec::ExecToLog '"$INSTDIR\hellomusic-native-host.exe" --unregister'
    Delete "$INSTDIR\com.hellomusic.desktop.json"
    Delete "$DESKTOP\Hello Music.lnk"
  ${EndIf}
!macroend
