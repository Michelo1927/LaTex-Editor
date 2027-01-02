# Aggiunte all'installer di Windows (electron-builder include questo file da solo).
#
# Di suo electron-builder ricrea l'icona sul desktop ogni volta che si lancia l'installer a mano, anche
# se era stata cancellata. Qui invece lo si chiede, in una pagina prima dell'installazione. La casella
# parte spuntata solo se l'icona c'è già. Gli aggiornamenti dall'app non chiedono e non cambiano niente.

!ifndef BUILD_UNINSTALLER
  Var desktopIcon          # 1 = alla fine l'icona deve esserci
  Var desktopIconChosen    # 1 = la casella è stata toccata: tornando sulla pagina resta la scelta fatta
  Var desktopIconCheckbox

  # Va letto prima dell'installazione: il disinstallatore della versione vecchia cancella l'icona.
  !macro readDesktopIcon
    ${if} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      StrCpy $desktopIcon 1
    ${else}
      StrCpy $desktopIcon 0
    ${endIf}
  !macroend

  # Serve alle installazioni senza finestre, che non passano dalla pagina.
  !macro customInit
    !insertmacro readDesktopIcon
  !macroend

  !macro customPageAfterChangeDir
    Page custom desktopIconPage

    Function desktopIconPage
      ${if} ${isUpdated}
        Abort
      ${endIf}

      # Si rilegge qui perché scegliendo «per tutti gli utenti» cambia la cartella del desktop.
      ${if} $desktopIconChosen != 1
        !insertmacro readDesktopIcon
      ${endIf}

      !insertmacro MUI_HEADER_TEXT "Icona sul desktop" "Scegli se vuoi aprire ${PRODUCT_NAME} anche dal desktop."
      nsDialogs::Create 1018
      Pop $0
      ${if} $0 == error
        Abort
      ${endIf}

      ${NSD_CreateCheckbox} 0 0 100% 12u "&Crea un'icona sul desktop"
      Pop $desktopIconCheckbox
      ${if} $desktopIcon == 1
        ${NSD_Check} $desktopIconCheckbox
      ${endIf}
      ${NSD_OnClick} $desktopIconCheckbox desktopIconClick
      ${NSD_CreateLabel} 0 20u 100% 24u "${PRODUCT_NAME} si trova comunque nel menu Start."
      Pop $0

      nsDialogs::Show
    FunctionEnd

    # La scelta si salva al clic: uscendo dalla pagina con «Indietro» andrebbe persa.
    Function desktopIconClick
      Pop $0
      StrCpy $desktopIconChosen 1
      ${NSD_GetState} $desktopIconCheckbox $0
      ${if} $0 == ${BST_CHECKED}
        StrCpy $desktopIcon 1
      ${else}
        StrCpy $desktopIcon 0
      ${endIf}
    FunctionEnd
  !macroend

  # Con $keepShortcuts a "false" electron-builder ha appena ricreato l'icona: se non è voluta si toglie.
  !macro customInstall
    ${if} $keepShortcuts == "false"
    ${andIf} $desktopIcon != 1
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
    ${endIf}
  !macroend
!endif
