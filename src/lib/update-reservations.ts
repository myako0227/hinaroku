// 番組表を取得して、今の契約プランで録音できる予約を作り直す。初回の起動と、会員確認・プランの変更のあとに使う。

import { loadConfig } from './config'
import { listKeywords, listPrograms, type DB } from './db'
import { fetchStaleRadikoStations, refreshEpg } from './epg-run'
import { syncReservationTimes } from './guide-refresh'
import { hasAreaFreePlan, listenableStationIds, syncStationLimit } from './listenable'
import { logger } from './logger'
import { reserveMatches } from './match-run'
import { startOnAirRecordings } from './record-run'
import { scheduleReservationTasks } from './scheduler'

let queue: Promise<void> = Promise.resolve()

/**
 * 停止中のキーワードでも、有効にするか判断できるように、どんな番組が対象になるかを出せるようにする。
 * 全キーワードの対象局のうち、聴ける局の番組表を取得する。
 */
async function fetchKeywordGuides(db: DB): Promise<void> {
  const areaFree = hasAreaFreePlan(db)
  const listenable = new Set(await listenableStationIds(areaFree))
  const ids = [...new Set(listKeywords(db).flatMap((k) => k.stations))].filter((id) => listenable.has(id))
  if (ids.length === 0) return
  await fetchStaleRadikoStations(db, loadConfig(), ids, { preferKeyStation: true, areaFree })
}

async function run(db: DB): Promise<void> {
  await syncStationLimit(db)
  await fetchKeywordGuides(db)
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
