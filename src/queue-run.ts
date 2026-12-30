import { openDb } from './lib/db'
import { loadDotenv } from './lib/env'
import { logger } from './lib/logger'
import { runQueue } from './lib/queue-worker'

// 順番待ち（聴き逃し・ポッドキャスト）を録音するエントリポイント。`npx tsx src/queue-run.ts` として、
// 画面のサーバーか定期実行が起動する（queue-spawn.ts）。待ちが無くなったら終了する。

async function main(): Promise<void> {
  loadDotenv()
  const db = openDb()
  try {
    await runQueue(db)
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  logger.error('queue-run fatal', error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
