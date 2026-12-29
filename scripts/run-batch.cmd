@echo off
rem hinaroku batch launcher. Task Scheduler runs this hidden via run-hidden.vbs.
rem You can also run it directly (a console shows and it logs to logs\batch.log).
setlocal
cd /d "%~dp0.."
if not exist logs mkdir logs
rem setup.bat がこのフォルダに Node.js を置いた場合は、それを使う
if exist "%CD%\.runtime\node\node.exe" set "PATH=%CD%\.runtime\node;%PATH%"
set "HINAROKU_LOG_FILE=%CD%\logs\batch.log"
rem Optional fatal-error notify fallback (used if it crashes before reading config)
rem set "HINAROKU_NTFY_TOPIC=your-ntfy-topic"
call npx tsx src/batch.ts
