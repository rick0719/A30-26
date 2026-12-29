$ErrorActionPreference = 'Stop'

$AppDir = Join-Path $PSScriptRoot 'a30-command-app'
if (-not (Test-Path (Join-Path $AppDir 'package.json'))) {
    throw "Projeto A30 não encontrado em: $AppDir"
}

$CliPath = Join-Path $env:LOCALAPPDATA 'GambiarraFree\engine\opencode-cli.exe'
if (-not (Test-Path $CliPath)) {
    Write-Warning "Gambiarra CLI não encontrado no caminho padrão. Configure GAMBIARRA_CLI_PATH antes de iniciar."
} else {
    $env:GAMBIARRA_CLI_PATH = $CliPath
}

if (-not $env:PORT) {
    $env:PORT = '3000'
}

Set-Location $AppDir
if (-not (Test-Path (Join-Path $AppDir 'node_modules'))) {
    Write-Host 'Instalando dependências do A30 + Gambiarra...' -ForegroundColor Cyan
    npm.cmd install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar dependências.' }
}

Write-Host "Iniciando GambiarraFree + A30 em http://127.0.0.1:$env:PORT" -ForegroundColor Green
npm.cmd run dev
