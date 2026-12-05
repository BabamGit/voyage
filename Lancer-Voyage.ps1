# Lance Voyage sur ce PC (Windows). Usage : clic droit → Exécuter avec PowerShell
#   ou :  powershell -ExecutionPolicy Bypass -File .\Lancer-Voyage.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new() } catch {}

Write-Host ""
Write-Host "  Voyage — demarrage sur ce PC" -ForegroundColor Cyan
Write-Host ""

$node = $null
$cmd = Get-Command node -ErrorAction SilentlyContinue
if ($cmd) { $node = $cmd.Source }
if (-not $node) {
  foreach ($c in @(
    "$env:ProgramFiles\nodejs\node.exe",
    "${env:ProgramFiles(x86)}\nodejs\node.exe",
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
  )) {
    if (Test-Path $c) { $node = $c; break }
  }
}
if (-not $node) {
  Write-Host "  Node.js n'est pas installe." -ForegroundColor Yellow
  Write-Host "  Installez la version LTS 22 :"
  Write-Host "    winget install OpenJS.NodeJS.LTS"
  Write-Host "  ou telechargez : https://nodejs.org/"
  Write-Host ""
  Start-Process "https://nodejs.org/"
  Read-Host "Appuyez sur Entree pour quitter"
  exit 1
}

Write-Host ("  Node.js : " + (& $node -v))
if (-not (Test-Path "dist\index.html")) {
  Write-Host "  Dossier dist\ manquant. Utilisez voyage-pc.zip complet." -ForegroundColor Red
  Read-Host "Entree pour quitter"; exit 1
}
New-Item -ItemType Directory -Force -Path data | Out-Null

Write-Host "  Pare-feu Windows : si une fenetre apparait, autorisez"
Write-Host "  Node.js pour les reseaux prives (Wi-Fi domicile)."
Write-Host "  Premiere fois : mot de passe sur le PC. Oublie :"
Write-Host "  double-cliquez Reinitialiser mot de passe.bat"
Write-Host ""

$env:DATA_DIR = Join-Path $PSScriptRoot 'data'
$env:HOST = '0.0.0.0'
$env:PORT = '8787'
$env:HTTPS_PORT = '8443'
& $node server\index.js
