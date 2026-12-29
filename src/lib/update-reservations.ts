// 番組表を取得して、今の契約プランで録音できる予約を作り直す。初回の起動と、会員確認・プランの変更のあとに使う。

import { loadConfig } from './config'
import { listPrograms, type DB } from './db'
import { refreshEpg } from './epg-run'
import { syncReservationTimes } from './guide-refresh'
import { syncStationLimit } from './listenable'
import { logger } from './logger'
import { reserveMatches } from './match-run'
import { startOnAirRecordings } from './record-run'
import { scheduleReservationTasks } from './scheduler'

let queue: Promise<void> = Promise.resolve()

async function run(db: DB): Promise<void> {
  await syncStationLimit(db)
  // 24 時間以内に取得した局は、取り直さない。
  await refreshEpg(db, loadConfig())
  reserveMatches(db, listPrograms(db))
  syncReservationTimes(db)
  await scheduleReservationTasks(db)
  await startOnAirRecordings(db)
}

/** 重ならないように順に実行する。失敗はログに残すだけにする（次の定期実行でも予約する）。 */
export function updateReservations(db: DB): Promise<void> {
  queue = queue
    .then(() => run(db))
    .catch((error: unknown) => {
      logger.error('予約を更新できません', error instanceof Error ? error.message : String(error))
    })
  return queue
}
