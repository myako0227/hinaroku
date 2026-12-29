import { loadConfig, loadSecrets } from './lib/config'
import { claimReservation, getReservation, openDb } from './lib/db'
import { loadDotenv } from './lib/env'
import { logger } from './lib/logger'
import { claimWaitingReservation, recordClaimedReservation } from './lib/record-run'
import { reservationTaskWindow, scheduleReservation, unscheduleReservation } from './lib/scheduler'

// 予約を録音するエントリポイント。`npx tsx src/record-one.ts <予約ID>` として、Windows タスクスケジューラ
// （scheduler.ts が登録。番組終了の 2 分後）か、放送中・放送済みの予約の即時開始（record-spawn.ts）が起動する。

async function main(): Promise<void> {
  const id = Number(process.argv[2])
  if (!Number.isInteger(id)) {
    logger.error('record-one: 予約IDを整数で指定してください（例: npx tsx src/record-one.ts 12）')
    process.exitCode = 1
    return
  }

  loadDotenv()
  const config = loadConfig()
  const secrets = loadSecrets()
  const db = openDb()
  try {
    const res = getReservation(db, id)
    if (!res) {
      logger.error(`record-one: 予約 ${id} が見つかりません`)
      return
    }
    if (res.status === 'recorded' || res.status === 'skipped') {
      logger.info(`record-one: 予約 ${id} は既に ${res.status} のためスキップ`)
      return
    }
    // ポーリングと競合しないよう原子的に確保。確保できなければ他が録音中。
    if (!claimReservation(db, id)) {
      logger.info(`record-one: 予約 ${id} は録音中か順番待ちのためスキップ`)
      return
    }
    const outcome = await recordClaimedReservation(db, config, secrets, res, new Date())
    logger.info(`record-one: 予約 ${id}「${res.title}」→ ${outcome}`)
    // 同時に録音する数の上限で待っている予約があれば、続けて録音する。
    for (let next = claimWaitingReservation(db); next; next = claimWaitingReservation(db)) {
      const result = await recordClaimedReservation(db, config, secrets, next, new Date())
      logger.info(`record-one: 予約 ${next.id}「${next.title}」→ ${result}`)
    }
  } finally {
    // このあとも保存が必要ならタスクを登録し直し、要らなければ片付ける（best-effort）。
    const latest = getReservation(db, id)
    if (latest && reservationTaskWindow(latest, new Date())) await scheduleReservation(latest)
    else await unscheduleReservation(id)
    db.close()
  }
}

main().catch((error: unknown) => {
  logger.error('record-one fatal', error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
