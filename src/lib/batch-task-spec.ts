// 定期実行（バッチ）の Windows タスクに関する純粋な定義。DB・プロセスに依存しないのでテストしやすい。
// 登録の実処理は batch-task.ts（scripts/install-task.ps1 を呼ぶ）。

/**
 * 登録する Windows タスク名（scripts/install-task.ps1 の既定値と一致させる）。
 * このアプリ専用の名前（他のアプリのタスクと名前が重ならないようにする）。
 */
export const BATCH_TASK_NAME = 'hinaroku'

/** 実行間隔（分）。全利用者で同じ値にする。 */
export const BATCH_INTERVAL_MINUTES = 30

/**
 * Windows タスクの繰り返し間隔（ISO 8601 の期間。例: PT30M, PT1H, PT1H30M）を分に変換する。
 * 解釈できない形式は null。
 */
export function parseIsoDurationMinutes(iso: string): number | null {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(iso.trim())
  if (!m || (m[1] === undefined && m[2] === undefined)) return null
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)
}

/** scripts/install-task.ps1 に渡す引数。 */
export function buildRegisterArgs(scriptPath: string): string[] {
  return [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
    '-IntervalMinutes',
    String(BATCH_INTERVAL_MINUTES),
  ]
}
