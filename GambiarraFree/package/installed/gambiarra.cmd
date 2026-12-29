@echo off
setlocal
set "ENGINE=%LOCALAPPDATA%\GambiarraFree\engine"
set "CLI=%ENGINE%\opencode-cli.exe"
if not exist "%CLI%" (
"C:\Users\snop0\AppData\Local\Programs\GambiarraFree\GambiarraFree.exe" --extract-engine
)
if not exist "%CLI%" (
echo [GambiarraFree] Nao foi possivel extrair opencode-cli.exe.
pause
exit /b 1
)
set "XDG_ROOT=%APPDATA%\GambiarraFree\xdg"
if exist "%APPDATA%\ai.larpcode.desktop.dev\xdg" set "XDG_ROOT=%APPDATA%\ai.larpcode.desktop.dev\xdg"
set "XDG_DATA_HOME=%XDG_ROOT%\data"
set "XDG_CONFIG_HOME=%XDG_ROOT%\config"
set "XDG_CACHE_HOME=%XDG_ROOT%\cache"
set "XDG_STATE_HOME=%XDG_ROOT%\state"
if exist "%ENGINE%\deps\tor\tor.exe" set "LARPCODE_TOR_BIN=%ENGINE%\deps\tor\tor.exe"
if exist "%ENGINE%\deps\tor\geoip" set "LARPCODE_TOR_GEOIP=%ENGINE%\deps\tor\geoip"
if exist "%ENGINE%\deps\impersonate\curl-impersonate.exe" set "LARPCODE_IMPERSONATE_BIN=%ENGINE%\deps\impersonate\curl-impersonate.exe"
if exist "C:\Users\snop0\AppData\Local\Programs\GambiarraFree\deps\whisper" set "GAMBIARRA_WHISPER_DIR=C:\Users\snop0\AppData\Local\Programs\GambiarraFree\deps\whisper"
"%CLI%" %*
