import type { DB, ReservationInput, ReservationRow } from './db'
import {
  programTitleKey,
  programWeekKey,
  type ProgramStationChoice,
  type ProgramWeekStationChoice,
} from './program-station-policy'
import type { Program } from './types'

interface ManagedReservation extends ReservationRow {
  keyword_ids: string
  title_key: string
  week_key: string
}

function managedReservations(db: DB): ManagedReservation[] {
  return db
    .prepare(
      `SELECT r.*, m.keyword_ids, m.title_key, m.week_key FROM key_station_reservations m
    JOIN reservations r ON r.id = m.reservation_id`,
    )
    .all() as ManagedReservation[]
}

/** 代替局で保存した履歴を優先順位に補い、地方局が増えても毎週の保存局を変えない。 */
export function withFallbackStationHistory(
  db: DB,
  keywordId: number,
  choices: readonly ProgramStationChoice[],
): ProgramStationChoice[] {
  const history = managedReservations(db)
    .filter(
      (row) =>
        ['pending', 'recording', 'recorded'].includes(row.status) &&
        (JSON.parse(row.keyword_ids) as number[]).includes(keywordId),
    )
    .sort((a, b) => a.ft.localeCompare(b.ft) || a.id - b.id)
  return choices.map((choice) => {
    const fallbackStationKeys = [
      ...new Set(
        history
          .filter((row) => row.title_key === choice.title && `${row.source}:${row.station_id}` !== choice.stationKey)
          .map((row) => `${row.source}:${row.station_id}`),
      ),
    ]
    return fallbackStationKeys.length > 0 ? { ...choice, fallbackStationKeys } : choice
  })
}

export function localNowStamp(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
}

export function reservationProgramIdentity(program: Pick<Program, 'source' | 'stationId' | 'ft' | 'title'>): string {
  return JSON.stringify([program.source, program.stationId, program.ft, program.title])
}

/** 通常キーワード・手動でも要求された予約は、局自動差し替えの管理から外す。 */
export function protectReservationFromStationUpdates(
  db: DB,
  input: Pick<ReservationInput, 'source' | 'stationId' | 'ft' | 'title'>,
): void {
  db.prepare(
    `DELETE FROM key_station_reservations WHERE reservation_id IN (
    SELECT id FROM reservations WHERE source = ? AND station_id = ? AND ft = ? AND title = ?
  )`,
  ).run(input.source, input.stationId, input.ft, input.title)
}

/** 開始済み・録音中・保存済み・手動キャンセル済みは別局へ切り替えない。 */
export function frozenProgramWeeks(db: DB, keywordId: number, now: string): ProgramWeekStationChoice[] {
  return managedReservations(db)
    .filter(
      (row) =>
        (JSON.parse(row.keyword_ids) as number[]).includes(keywordId) &&
        ['pending', 'failed', 'recording', 'recorded', 'canceled'].includes(row.status) &&
        (row.ft <= now || ['recording', 'recorded', 'canceled'].includes(row.status)),
    )
    .map((row) => ({ title: row.title_key, week: row.week_key, stationKey: `${row.source}:${row.station_id}` }))
}

/** この設定だけで新規作成した予約に由来を付ける。既存・手動・通常キーワードの予約は対象外。 */
export function tagKeyStationReservation(
  db: DB,
  input: ReservationInput,
  keywordIds: number[],
  inserted: boolean,
): void {
  const row = db
    .prepare('SELECT id FROM reservations WHERE source = ? AND station_id = ? AND ft = ? AND title = ?')
    .get(input.source, input.stationId, input.ft, input.title) as { id: number }
  if (!inserted && !db.prepare('SELECT 1 FROM key_station_reservations WHERE reservation_id = ?').get(row.id)) return
  db.prepare(
    `INSERT INTO key_station_reservations (reservation_id, keyword_ids, title_key, week_key)
    VALUES (?, ?, ?, ?) ON CONFLICT(reservation_id) DO UPDATE SET keyword_ids = excluded.keyword_ids`,
  ).run(row.id, JSON.stringify(keywordIds), programTitleKey(input.title), programWeekKey(input.ft))
}

/** 番組表更新で選択が変わった未放送予約だけ差し替える。手動等の予約は由来テーブルに無い。 */
export function reconcileKeyStationReservations(
  db: DB,
  desired: readonly { program: Program; keywordIds: number[] }[],
  now: string,
): number {
  const selected = new Set(desired.map(({ program }) => reservationProgramIdentity(program)))
  let removed = 0
  for (const row of managedReservations(db)) {
    if (row.status !== 'pending' || row.ft <= now) continue
    const identity = reservationProgramIdentity({
      source: row.source as Program['source'],
      stationId: row.station_id,
      ft: row.ft,
      title: row.title,
    })
    if (selected.has(identity)) continue
    const keywordIds = JSON.parse(row.keyword_ids) as number[]
    const hasReplacement = desired.some(
      (hit) =>
        programTitleKey(hit.program.title) === row.title_key &&
        (programWeekKey(hit.program.ft) === row.week_key ||
          (row.program_id !== '' && hit.program.source === row.source && hit.program.programId === row.program_id)) &&
        hit.keywordIds.some((id) => keywordIds.includes(id)),
    )
    if (!hasReplacement) continue
    db.prepare('DELETE FROM key_station_reservations WHERE reservation_id = ?').run(row.id)
    removed += db.prepare("DELETE FROM reservations WHERE id = ? AND status = 'pending'").run(row.id).changes
  }
  return removed
}

/** 予約の局・日時が同じ場合も、番組表の終了時刻等を最新にする（この設定の未放送予約だけ）。 */
export function updateKeyStationReservation(db: DB, input: ReservationInput, now: string): void {
  db.prepare(
    `UPDATE reservations SET station_name = ?, area_id = ?, program_id = ?, to_time = ?, url = ?
    WHERE source = ? AND station_id = ? AND ft = ? AND title = ? AND status = 'pending' AND ft > ?
      AND id IN (SELECT reservation_id FROM key_station_reservations)`,
  ).run(
    input.stationName,
    input.areaId,
    input.programId,
    input.toTime,
    input.url,
    input.source,
    input.stationId,
    input.ft,
    input.title,
    now,
  )
}
