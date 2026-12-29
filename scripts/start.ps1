# 画面を起動してブラウザで開く。start.bat から実行する。
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"
Set-Location $Root

if (Test-Server) { Start-Process $Url; exit 0 }
if (-not (Test-Path (Join-Path $Root '.next\BUILD_ID'))) {
  Write-Host '先に setup.bat を実行してください。' -ForegroundColor Red
  exit 1
}

Use-LocalRuntime
Write-Host "ひな録 を起動します。$Url"
Write-Host 'このウィンドウを閉じると画面は使えなくなります（予約の録音は続きます）。'

# サーバーが応答したらブラウザを開く。
$null = Start-Job -ArgumentList $Url, "$PSScriptRoot\common.ps1" -ScriptBlock {
  param($Url, $Common)
  . $Common
  for ($i = 0; $i -lt 60; $i++) {
    if (Test-Server) { Start-Process $Url; break }
    Start-Sleep -Seconds 1
  }
}
npm.cmd start
exit $LASTEXITCODE
