@echo off
rem Download the queued items (on-demand / podcast) via queue-run. Launched hidden (via run-hidden.vbs)
rem by the UI server or the batch (queue-spawn.ts) so it keeps running after the UI is closed.
setlocal
cd /d "%~dp0.."
if not exist logs mkdir logs
rem setup.bat がこのフォルダに Node.js を置いた場合は、それを使う
if exist "%CD%\.runtime\node\node.exe" set "PATH=%CD%\.runtime\node;%PATH%"
set "HINAROKU_LOG_FILE=%CD%\logs\queue.log"
call npx tsx src/queue-run.ts
