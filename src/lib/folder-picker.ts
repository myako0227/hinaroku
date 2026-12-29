// この PC のフォルダ選択ダイアログを開く。ブラウザからはフォルダの場所を受け取れないので、サーバ側で開く。

import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { logger } from './logger'

/** 選んでいる間は待つ。閉じ忘れたダイアログは、この時間で閉じる。 */
const PICK_TIMEOUT_MS = 10 * 60_000

// ブラウザの後ろに隠れないように、最前面の見えないウィンドウを親にする。
// 最初に開くフォルダは、引用符の扱いを避けるために環境変数で渡す。
const SCRIPT = [
  'Add-Type -AssemblyName System.Windows.Forms',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0 }',
  '$owner.Show()',
  '$owner.Activate()',
  '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
  '$dialog.Description = $env:HINAROKU_DIALOG_TITLE',
  '$dialog.SelectedPath = $env:HINAROKU_INITIAL_DIR',
  "if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($dialog.SelectedPath) }",
  '$owner.Close()',
].join('; ')

/** 選んだフォルダ。キャンセルしたとき・開けないときは空文字。 */
export function pickFolder(title: string, initialDir = ''): Promise<string> {
  if (process.platform !== 'win32') return Promise.resolve('')
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  return new Promise((resolve) => {
    execFile(
      powershell,
      ['-NoProfile', '-STA', '-Command', SCRIPT],
      {
        env: {
          ...process.env,
          HINAROKU_DIALOG_TITLE: title,
          HINAROKU_INITIAL_DIR: initialDir.replaceAll('/', '\\'),
        },
        timeout: PICK_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) logger.error('フォルダの選択を開けません', error.message)
        resolve(error ? '' : stdout.trim())
      },
    )
  })
}
