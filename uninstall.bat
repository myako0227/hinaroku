@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall-task.ps1" -RemoveReservationTasks
pause
