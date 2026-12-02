; Adds a welcome screen to the setup wizard
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Pinboard"
  !define MUI_WELCOMEPAGE_TEXT "Draw, pin up photos and share the whole board as a single file.$\r$\n$\r$\nSetup will ask where to install Pinboard, then add shortcuts to your desktop and Start menu.$\r$\n$\r$\nClick Next to continue."
  !insertmacro MUI_PAGE_WELCOME
!macroend
