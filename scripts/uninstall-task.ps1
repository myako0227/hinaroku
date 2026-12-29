# Remove the hinaroku batch scheduled task.
#   powershell -ExecutionPolicy Bypass -File scripts\uninstall-task.ps1
#
# Note: per-reservation tasks (hinaroku-res-*) delete themselves after recording (record-one),
# and also expire via EndBoundary + DeleteExpiredTaskAfter, so they usually need no manual cleanup.
# Pass -RemoveReservationTasks to sweep any leftovers.
#
# NOTE: keep this file ASCII-only (Windows PowerShell 5 reads .ps1 as the system code page
# unless there is a UTF-8 BOM).

param(
  [string]$TaskName = 'hinaroku',
  [switch]$RemoveReservationTasks
)

$ErrorActionPreference = 'SilentlyContinue'

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host ("Removed: {0}" -f $TaskName)

if ($RemoveReservationTasks) {
  Get-ScheduledTask -TaskName 'hinaroku-res-*' | ForEach-Object {
    Unregister-ScheduledTask -TaskName $_.TaskName -Confirm:$false
    Write-Host ("Removed: {0}" -f $_.TaskName)
  }
}
