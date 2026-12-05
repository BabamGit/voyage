@echo off
REM Chemins absolus System32 : certains environnements n'ont pas System32 dans le PATH.
if exist "%SystemRoot%\System32\chcp.com" (
  "%SystemRoot%\System32\chcp.com" 65001 >nul
)
title Voyage
cd /d "%~dp0"

echo.
echo  ========================================
echo   Voyage — demarrage sur ce PC
echo  ========================================
echo.

set "NODE_EXE="
if exist "%SystemRoot%\System32\where.exe" (
  for /f "delims=" %%i in ('"%SystemRoot%\System32\where.exe" node 2^>nul') do (
    if not defined NODE_EXE set "NODE_EXE=%%i"
  )
)
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"

if not defined NODE_EXE (
  echo  Node.js n'est pas installe ^(ou pas trouve^).
  echo.
  echo  1. Ouvrez https://nodejs.org/
  echo  2. Telechargez la version "LTS" - 22.x recommandee
  echo  3. Installez-la ^(cochez "Add to PATH"^)
  echo  4. Fermez cette fenetre, puis double-cliquez a nouveau
  echo     sur "Lancer Voyage.bat"
  echo.
  echo  Ou dans PowerShell :
  echo    winget install OpenJS.NodeJS.LTS
  echo.
  start https://nodejs.org/
  pause
  exit /b 1
)

echo  Node.js detecte :
"%NODE_EXE%" -v
echo.

if not exist "dist\index.html" (
  echo  Dossier dist\ introuvable.
  echo  Utilisez le paquet voyage-pc.zip complet, ou lancez :
  echo    npm install
  echo    npm run build
  echo.
  pause
  exit /b 1
)

if not exist "data" mkdir data

echo  Au premier lancement, Windows peut demander d'autoriser
echo  Node.js dans le pare-feu : choisissez "Reseaux prives"
echo  (Wi-Fi / domicile) pour ouvrir Voyage depuis le telephone.
echo.
echo  Premiere fois : choisissez un mot de passe sur le PC.
echo  Mot de passe oublie : "Reinitialiser mot de passe.bat"
echo.
echo  Demarrage...
echo.

set DATA_DIR=%~dp0data
set HOST=0.0.0.0
set PORT=8787
set HTTPS_PORT=8443
set TRUST_PROXY=
"%NODE_EXE%" server\index.js
echo.
echo  Voyage s'est arrete.
pause
