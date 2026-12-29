// Windows タスクスケジューラのタスクを読み取る共通処理（サーバー・バッチ共用）。
// このアプリのタスクは専用の名前（定期実行 hinaroku、NHK 予約 hinaroku-res-<ID>）で管理するので、
// 名前で引けばこのアプリのタスクになる。出力は UTF-8 の JSON で受け取る（日本語を含むパスでも化けない）。

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const PS_TIMEOUT_MS = 60_000

export interface ScheduledTaskInfo {
  name: string
  /** 先頭のトリガーの繰り返し間隔（ISO 8601。例 PT30M）。無ければ空。 */
  interval: string
  /** 先頭のトリガーの開始日時（例 2026-11-30T19:00:00）。無ければ空。 */
  startBoundary: string
  /** 先頭の操作の作業フォルダ。無ければ空。 */
  workingDir: string
}

/** タスクが今のフォルダのものか（大文字小文字と、末尾の区切りの違いは同じとみなす）。 */
export function isSameFolder(a: string, b: string): boolean {
  const normalize = (p: string): string =>
    p
      .replace(/[\\/]+$/, '')
      .replaceAll('/', '\\')
      .toLowerCase()
  return normalize(a) === normalize(b)
}

/** PowerShell の単一引用符文字列にする（' を '' にエスケープ）。 */
export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/** PowerShell が出した JSON（配列または単一オブジェクト、空）をタスク一覧にする。 */
export function parseTaskListJson(stdout: string): ScheduledTaskInfo[] {
  const text = stdout.trim()
  if (!text) return []
  const raw = JSON.parse(text) as unknown
  const items = Array.isArray(raw) ? raw : [raw]
  return items.map((item) => {
    const o = (item ?? {}) as Record<string, unknown>
    const s = (v: unknown): string => (v == null ? '' : String(v))
    return { name: s(o.name), interval: s(o.interval), startBoundary: s(o.startBoundary), workingDir: s(o.workingDir) }
  })
}

/**
 * 複数行のスクリプトを実行する。-Command に複数行を直接渡すと Windows の引数引き渡しで失敗するため、
 * UTF-16LE の Base64 にして -EncodedCommand で渡す。出力は UTF-8（スクリプト側で設定する）。
 */
export function runPowerShellScript(script: string): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    timeout: PS_TIMEOUT_MS,
    windowsHide: true,
    encoding: 'utf8',
  }).then((r) => String(r.stdout))
}

/**
 * 名前（ワイルドカード可）に一致するタスクを一覧する。該当なしは空配列。
 * 「見つからない」以外の失敗（アクセス拒否など）は例外にする。
 */
export async function listScheduledTasks(namePattern: string): Promise<ScheduledTaskInfo[]> {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'try {',
    `  $tasks = @(Get-ScheduledTask -TaskName ${psQuote(namePattern)} -ErrorAction Stop)`,
    '} catch {',
    '  if ($_.CategoryInfo.Category -eq "ObjectNotFound") { $tasks = @() } else { throw }',
    '}',
    '$out = @($tasks | ForEach-Object {',
    '  [pscustomobject]@{',
    '    name = $_.TaskName',
    '    interval = [string]$_.Triggers[0].Repetition.Interval',
    '    startBoundary = [string]$_.Triggers[0].StartBoundary',
    '    workingDir = [string]$_.Actions[0].WorkingDirectory',
    '  }',
    '})',
    'ConvertTo-Json -InputObject $out -Compress',
    'exit 0',
  ].join('\n')
  return parseTaskListJson(await runPowerShellScript(script))
}
