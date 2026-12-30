@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall-task.ps1" -RemoveReservationTasks
rem Delete the saved radiko login (mail and password).
if exist "%~dp0secrets.yaml" del /f /q "%~dp0secrets.yaml"
pause
