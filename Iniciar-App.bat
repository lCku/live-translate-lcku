@echo off
cd /d "%~dp0"
set "APP_EXE=native\LiveTranslateApp\bin\Release\net8.0-windows\LiveTranslateApp.exe"
if not exist "%APP_EXE%" (
  echo Compilando Live Translate App...
  dotnet build native\LiveTranslateApp\LiveTranslateApp.csproj -c Release
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
start "" "%APP_EXE%"
