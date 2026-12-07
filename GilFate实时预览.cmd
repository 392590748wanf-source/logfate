@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
set "GILFATE_PREVIEW_ELECTRON=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%GILFATE_PREVIEW_ELECTRON%" (
  echo Electron was not found. Run pnpm install in the project folder.
  pause
  exit /b 1
)
start "" "%GILFATE_PREVIEW_ELECTRON%" "%~dp0tools\client-preview.cjs"
