@echo off
chcp 65001 >nul 2>&1
title A30 Command - Hospedeiro Windows (2 Tuneis + Telegram)
echo =======================================================
echo  A30 Command - Inicializador Windows (PC / Notebook)
echo =======================================================

set "SCRIPT=%~dp0iniciar_a30.py"
if not exist "%SCRIPT%" (
  if exist "%USERPROFILE%\iniciar_a30.py" (
    set "SCRIPT=%USERPROFILE%\iniciar_a30.py"
  )
)

if not exist "%SCRIPT%" (
  echo [ERRO] iniciar_a30.py nao encontrado em %USERPROFILE% nem na pasta atual.
  echo Baixe o arquivo iniciar_a30.py na aba Hospedeiro do A30 Command.
  pause
  exit /b 1
)

where py >nul 2>&1
if %errorlevel%==0 (
  py -3 "%SCRIPT%" %*
  goto :fim
)

where python >nul 2>&1
if %errorlevel%==0 (
  python "%SCRIPT%" %*
  goto :fim
)

echo [ERRO] Python 3 nao encontrado no Windows.
echo Instale com: winget install Python.Python.3.12
pause
exit /b 1

:fim
if not %errorlevel%==0 (
  echo.
  echo [AVISO] O lancador encerrou com codigo %errorlevel%.
  pause
)
