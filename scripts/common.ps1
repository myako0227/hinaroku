# setup.ps1 と start.ps1 で使う共通の処理。
$Root = Split-Path $PSScriptRoot -Parent
$Url = 'http://localhost:4939'

# このフォルダに置いた Node.js があれば、この画面の中でだけ優先する（PC の設定は変えない）。
$Runtime = Join-Path $Root '.runtime'
function Use-LocalRuntime {
  $node = Join-Path $Runtime 'node'
  if (Test-Path (Join-Path $node 'node.exe')) { $env:Path = "$node;$env:Path" }
}

function Test-Command([string]$Name) {
  [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Test-Server {
  $client = New-Object Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', 4939); $true } catch { $false } finally { $client.Close() }
}
