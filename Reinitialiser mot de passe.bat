@echo off
if exist "%SystemRoot%\System32\chcp.com" (
  "%SystemRoot%\System32\chcp.com" 65001 >nul
)
title Voyage — reinitialiser le mot de passe
cd /d "%~dp0"

echo.
echo  ========================================
echo   Reinitialiser le mot de passe Voyage
echo  ========================================
echo.
echo  Cela supprime data\auth.json (mot de passe + sessions).
echo  Vos voyages dans data\trips\ sont conserves.
echo.
echo  Ensuite, relancez "Lancer Voyage.bat" et choisissez
echo  un nouveau mot de passe depuis le PC (localhost).
echo.
set /p CONFIRM=Taper OUI pour confirmer : 
if /I not "%CONFIRM%"=="OUI" (
  echo Annule.
  pause
  exit /b 0
)

if exist "data\auth.json" (
  del /f /q "data\auth.json"
  echo  auth.json supprime.
) else (
  echo  Aucun auth.json - deja reinitialise ou premiere installation.
)
echo.
echo  Relancez maintenant "Lancer Voyage.bat".
pause
