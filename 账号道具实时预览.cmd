@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0tools\inventory-preview.cjs"
