// 待ちの項目があるのに録音するプロセスが動いていなければ起動する。画面のサーバーと定期実行から呼ぶ。

import { hasUnfinishedDownloads, type DB } from './db'
import { logger } from './logger'
import { isQueueWorkerRunning } from './queue-lock'
import { spawnHidden } from './record-spawn'

/** 起動してから目印を取るまでの間に、重ねて起動しないための待ち時間。 */
const SPAWN_INTERVAL_MS = 10_000
let lastSpawn = 0

export async function ensureQueueWorker(db: DB): Promise<void> {
  try {
    if (!hasUnfinishedDownloads(db) || (await isQueueWorkerRunning())) return
    if (Date.now() - lastSpawn < SPAWN_INTERVAL_MS) return
    lastSpawn = Date.now()
    await spawnHidden('run-queue.cmd', [], '順番待ち')
  } catch (error) {
    logger.error('順番待ちの処理を起動できません', error instanceof Error ? error.message : String(error))
  }
}
