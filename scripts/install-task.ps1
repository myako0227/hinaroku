# Register a Windows Scheduled Task that runs the hinaroku batch
# (fetch EPG -> match keywords -> reserve -> record) at a fixed interval, with NO visible window.
# Admin rights are NOT required (runs as the logged-on user).
#
# Usage (PowerShell):
#   powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1 -IntervalMinutes 15
#
# Hidden: the task launches wscript.exe //B run-hidden.vbs, and the VBS runs the batch via
# WshShell.Run(cmd, 0, False) so no console window ever appears (does not disturb your work/videos).
#
# The task name is dedicated to this app (default 'hinaroku'). Running this again replaces it.
#
# NOTE: keep this file ASCII-only. Windows PowerShell 5 reads .ps1 as the system code page
# unless there is a UTF-8 BOM, so non-ASCII here would be mis-decoded and break parsing.

param(
  [int]$IntervalMinutes = 30,
  [string]$TaskName = 'hinaroku'
)

$ErrorActionPreference = 'Stop'
$proj = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$vbs  = Join-Path $proj 'scripts\run-hidden.vbs'
$cmd  = Join-Path $proj 'scripts\run-batch.cmd'

$action = New-ScheduledTaskAction -Execute 'wscript.exe' `
  -Argument ("//B //Nologo `"{0}`" `"{1}`"" -f $vbs, $cmd) -WorkingDirectory $proj

# Trigger: start now, repeat every $IntervalMinutes forever.
# (Copy the Repetition from a throwaway trigger to avoid -RepetitionDuration version quirks.)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date)
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) `
  -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
  -RepetitionDuration (New-TimeSpan -Days 3650)).Repetition

$settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 6)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'hinaroku: fetch EPG, reserve and record (hidden window)' -Force | Out-Null

Write-Host ("Registered: {0}  (every {1} min, hidden window)" -f $TaskName, $IntervalMinutes)
Write-Host ("Test now  : Start-ScheduledTask -TaskName {0}   then check logs\batch.log" -f $TaskName)
Write-Host  "Remove    : powershell -ExecutionPolicy Bypass -File scripts\uninstall-task.ps1"
