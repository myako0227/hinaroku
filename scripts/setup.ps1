# 初回の準備と更新後の作り直し。setup.bat から実行する。
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"
Set-Location $Root

function Stop-Setup([string]$Message) {
  Write-Host ""
  Write-Host $Message -ForegroundColor Red
  exit 1
}

# Node.js と ffmpeg は、利用者が入れているものがあればそのまま使う。
# 無ければ配布元から取得して .runtime に置く（PC へのインストールや PATH の変更はしない）。
function Get-NodeMajor {
  if (-not (Test-Command 'node')) { return 0 }
  [int]((node -p 'process.versions.node').Split('.')[0])
}

# 配布元のチェックサムと一致する zip だけを展開する。
function Get-Tool([string]$Name, [string]$BaseUrl, [string]$SumFile, [string]$Pattern) {
  Write-Host "$Name を取得しています..."
  $sums = (New-Object Net.WebClient).DownloadString("$BaseUrl/$SumFile")
  $line = $sums -split "`n" | Where-Object { $_.Trim() -match "^[0-9a-f]{64}\s+$Pattern$" } | Select-Object -First 1
  if (-not $line) { Stop-Setup "$Name の配布ファイルが見つかりません: $BaseUrl" }
  $hash, $file = $line.Trim() -split '\s+'

  $work = Join-Path $Runtime 'download'
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  $null = New-Item -ItemType Directory -Force $work
  $zip = Join-Path $work $file
  Invoke-WebRequest "$BaseUrl/$file" -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $hash) { Stop-Setup "$Name の取得内容が壊れています。もう一度実行してください。" }
  Expand-Archive $zip -DestinationPath (Join-Path $work 'files')
  $target = Join-Path $Runtime $Name
  if (Test-Path $target) { Remove-Item $target -Recurse -Force }
  Move-Item (Get-ChildItem (Join-Path $work 'files') -Directory | Select-Object -First 1).FullName $target
  Remove-Item $work -Recurse -Force
}

# config.yaml で ffmpeg の場所を指定しているか。
function Test-FfmpegConfigured {
  $config = Join-Path $Root 'config.yaml'
  if (-not (Test-Path $config)) { return $false }
  [bool](Get-Content $config -Encoding UTF8 | Where-Object { $_ -match '^\s*ffmpeg_path\s*:' -and $_ -notmatch ':\s*[''"]?ffmpeg[''"]?\s*(#.*)?$' })
}

function Invoke-Npm {
  npm.cmd @args
  if ($LASTEXITCODE -ne 0) { Stop-Setup "準備に失敗しました（npm $args）。上の表示を確認してください。" }
}

# このフォルダの定期実行と予約のタスク。
function Get-AppTasks {
  @(Get-ScheduledTask -TaskName 'hinaroku*' -ErrorAction SilentlyContinue |
      Where-Object { $_.Actions[0].WorkingDirectory -eq $Root })
}

# 画面を閉じていても動く録音や定期実行。
function Test-Recording {
  [bool](Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='cmd.exe'" | Where-Object {
      $marker = if ($_.Name -eq 'node.exe') { "$Root\" } else { "$Root\scripts\run-" }
      "$($_.CommandLine)".IndexOf($marker, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
}

if (Test-Server) { Stop-Setup 'ひな録 が起動中です。起動しているウィンドウを閉じてから、もう一度実行してください。' }

# 更新の途中でタスクが動き出さないように止めて、終わったら（失敗しても）戻す。
try {
Get-AppTasks | Disable-ScheduledTask | Out-Null
if (Test-Recording) { Stop-Setup '録音中です。録音が終わってから、もう一度実行してください。' }

$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

Use-LocalRuntime
# better-sqlite3 のビルド済み部品がある LTS 版だけを使う。
if (@(22, 24, 26) -notcontains (Get-NodeMajor)) {
  Get-Tool 'node' 'https://nodejs.org/dist/latest-v24.x' 'SHASUMS256.txt' 'node-v[\d.]+-win-x64\.zip'
  Use-LocalRuntime
}
if (-not (Test-Command 'ffmpeg') -and -not (Test-FfmpegConfigured) -and -not (Test-Path (Join-Path $Runtime 'ffmpeg\bin\ffmpeg.exe'))) {
  Get-Tool 'ffmpeg' 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest' 'checksums.sha256' 'ffmpeg-n8\.1-latest-win64-lgpl-8\.1\.zip'
}

Write-Host '必要な部品を取得しています（数分かかります）...'
Invoke-Npm ci --no-audit --no-fund
Write-Host '画面を組み立てています...'
Invoke-Npm run build
} finally {
  Get-AppTasks | Enable-ScheduledTask | Out-Null
}

Write-Host ''
Write-Host '準備ができました。次からは start.bat をダブルクリックして起動します。' -ForegroundColor Green
if (-not $env:HINAROKU_NO_START) {
  Start-Process (Join-Path $Root 'start.bat')
}
