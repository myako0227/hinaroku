import { isInHistory, listReservations, reservationRecordKey, type DB, type ReservationRow } from './db'
import { liveRecordKey } from './record-run'
import type { Source } from './types'

/** 録音済の予約のうち、録音履歴を削除したもの。画面では未録音として扱い、もう一度録音できる。 */
export function isHistoryDeleted(db: DB, r: ReservationRow): boolean {
  if (r.status !== 'recorded') return false
  return ![reservationRecordKey(r), liveRecordKey(r)].some((key) => isInHistory(db, r.source as Source, key))
}

/** 画面の番組に状態を出すための予約。 */
export function listShownReservations(db: DB): ReservationRow[] {
  return listReservations(db).filter((r) => !isHistoryDeleted(db, r))
}

export function reservationStatuses(db: DB): Record<string, string> {
  return Object.fromEntries(
    listShownReservations(db).map((r) => [`${r.source}|${r.station_id}|${r.ft}|${r.title}`, r.status]),
  )
}
