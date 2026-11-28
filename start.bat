@echo off
REM language: Batch, file: start.bat
REM Serves this folder over http so ES modules load. Double-click to run.
setlocal
cd /d "%~dp0"
set PORT=8080
set URL=http://localhost:%PORT%/index.html

where py >nul 2>nul
if %errorlevel%==0 (
  echo [ECG Grid] serving on %URL%
  start "" "%URL%"
  py -3 -m http.server %PORT%
  goto :end
)

where python >nul 2>nul
if %errorlevel%==0 (
  echo [ECG Grid] serving on %URL%
  start "" "%URL%"
  python -m http.server %PORT%
  goto :end
)

where npx >nul 2>nul
if %errorlevel%==0 (
  echo [ECG Grid] serving on %URL%
  start "" "%URL%"
  npx --yes serve -l %PORT% .
  goto :end
)

echo.
echo No Python or Node found on PATH.
echo Install Python from python.org, or open this folder in VS Code and use Live Server.
echo.
pause

:end
endlocal
