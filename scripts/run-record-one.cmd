@echo off
rem Record one reservation via record-one (%1 = reservation id).
rem Launched hidden (via run-hidden.vbs) by the per-reservation task (hinaroku-res-*) 2 minutes after the
rem program ends, or right away (record-spawn.ts) for a program that is on air or already over.
setlocal
cd /d "%~dp0.."
if not exist logs mkdir logs
rem setup.bat がこのフォルダに Node.js を置いた場合は、それを使う
if exist "%CD%\.runtime\node\node.exe" set "PATH=%CD%\.runtime\node;%PATH%"
set "HINAROKU_LOG_FILE=%CD%\logs\record-one.log"
call npx tsx src/record-one.ts %~1
