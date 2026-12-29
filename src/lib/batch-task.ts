// 定期実行（バッチ）の Windows タスクを、サーバーの起動時に登録する（サーバー専用）。
// 実登録は scripts/install-task.ps1 に任せ、ここは呼び出しと状態確認だけを持つ。
// タスクはこのアプリ専用の名前（BATCH_TASK_NAME）で管理する。認証情報・録音は扱わない。Windows 以外では何もしない。

import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { BATCH_INTERVAL_MINUTES, BATCH_TASK_NAME, buildRegisterArgs, parseIsoDurationMinutes } from './batch-task-spec'
import { logger } from './logger'
import { isSameFolder, listScheduledTasks } from './scheduled-tasks'

const execFileAsync = promisify(execFile)
const PS_TIMEOUT_MS = 60_000

/** 起動時に呼ぶ。タスクが未登録か、間隔やフォルダ（移動・入れ直し）が違えば登録し直す。 */
export async function ensureBatchTask(): Promise<void> {
  if (process.platform !== 'win32') return
  const tasks = await listScheduledTasks(BATCH_TASK_NAME)
  const task = tasks.find((t) => t.name.toLowerCase() === BATCH_TASK_NAME.toLowerCase())
  const current =
    task &&
    parseIsoDurationMinutes(task.interval) === BATCH_INTERVAL_MINUTES &&
    isSameFolder(task.workingDir, process.cwd())
  if (current) return
  // Next.js は起動ディレクトリ（プロジェクト直下）を cwd として動く前提（DB もこの相対パス）。
  const script = join(process.cwd(), 'scripts', 'install-task.ps1')
  await execFileAsync('powershell.exe', buildRegisterArgs(script), { timeout: PS_TIMEOUT_MS, windowsHide: true })
  logger.info('定期実行タスクを登録しました', { intervalMinutes: BATCH_INTERVAL_MINUTES })
}
