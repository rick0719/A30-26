@echo off
chcp 65001 >nul 2>&1
title A30 Command - Faxina e Instalacao Completa (Windows)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0limpar_e_instalar_windows.ps1" %*
if %errorlevel%==0 (
  echo.
  echo Iniciando A30 Command automaticamente...
  call "%~dp0subir_tudo_a30.bat"
) else (
  echo.
  echo [AVISO] A instalacao terminou com alertas. Pressione qualquer tecla...
  pause
)
