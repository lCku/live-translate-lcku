@echo off
cd /d "%~dp0"
echo === Live Translate V3 - Verificacion de Entorno ===
echo.
where node >nul 2>nul && (for /f "delims=" %%v in ('node -v') do echo [OK] Node.js: %%v) || echo [FALTA] Node.js (instala LTS desde nodejs.org)
where dotnet >nul 2>nul && (for /f "delims=" %%v in ('dotnet --version') do echo [OK] .NET SDK: %%v) || echo [INFO] .NET SDK no detectado (necesario solo para compilar binarios)
where ffmpeg >nul 2>nul && echo [OK] FFmpeg detectado (opcional, para modo VB-Cable) || echo [INFO] FFmpeg no encontrado (no hace falta en modo WASAPI)
if exist "node_modules" (echo [OK] node_modules instalado) else (echo [FALTA] Ejecuta: npm install)
if exist "native\WasapiCapture\bin\Release\net8.0-windows\WasapiCapture.exe" (echo [OK] WasapiCapture.exe compilado) else (echo [FALTA] Compila native\WasapiCapture)
if exist "native\LiveTranslateApp\bin\Release\net8.0-windows\LiveTranslateApp.exe" (echo [OK] LiveTranslateApp.exe compilado) else (echo [FALTA] Compila native\LiveTranslateApp)
echo.
pause
