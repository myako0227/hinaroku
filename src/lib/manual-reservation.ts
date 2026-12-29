// 画面から 1 番組ずつ予約・保存・取り消しする操作。

import { stationFilter } from './station-availability'
import {
  cancelReservation,
  listReservations,
  restoreReservation,
  showReservation,
  updateReservationStatus,
  upsertReservation,
  type DB,
  type ReservationInput,
  type ReservationRow,
} from './db'
import { stampToDate } from './record-run'
import { isHistoryDeleted } from './reservation-statuses'
import { spawnRecordOne } from './record-spawn'

export type ProgramKey = Pick<ReservationInput, 'source' | 'stationId' | 'ft' | 'title'>

export function findReservation(db: DB, key: ProgramKey): ReservationRow | undefined {
  return listReservations(db).find(
    (r) => r.source === key.source && r.station_id === key.stationId && r.ft === key.ft && r.title === key.title,
  )
}

/** 予約する。取り消し・失敗・期限切れの予約があれば、予約中に戻す。予約中・録音中・録音済みは変えない（録音履歴を削除した分は除く）。 */
export function requestReservation(db: DB, input: ReservationInput): void {
  if (!stationFilter(db)(input.source, input.stationId)) return
  const existing = findReservation(db, input)
  if (!existing) upsertReservation(db, input)
  else if (existing.status === 'canceled') restoreReservation(db, existing.id)
  else if (existing.status === 'failed' || existing.status === 'skipped' || isHistoryDeleted(db, existing)) {
    updateReservationStatus(db, existing.id, 'pending')
    showReservation(db, existing.id)
  }
}

/** 予約中なら取り消す。取り消した予約を返す。 */
export function cancelProgramReservation(db: DB, key: ProgramKey): ReservationRow | null {
  const existing = findReservation(db, key)
  return existing && cancelReservation(db, existing.id) ? existing : null
}

/**
 * 放送済みの radiko の予約は、定期実行を待たずにすぐタイムフリーで保存し始める。
 * 放送中・これからの番組では何もしない。始めたら true。
 */
export async function startTimefreeSave(
  db: DB,
  key: ProgramKey,
  opts: { now?: Date; start?: (id: number) => Promise<boolean> } = {},
): Promise<boolean> {
  const r = findReservation(db, key)
  if (!r || r.source !== 'radiko' || r.status !== 'pending') return false
  const end = stampToDate(r.to_time)
  if (!end || end > (opts.now ?? new Date())) return false
  return (opts.start ?? spawnRecordOne)(r.id)
}
