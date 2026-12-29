import { fetchDatePrograms } from '../epg/radiko'
import {
  listPrograms,
  listReservations,
  updateReservationTimes,
  upsertPrograms,
  type DB,
  type ReservationRow,
} from './db'
import { logger } from './logger'
import type { Program } from './types'

// 放送時刻の変更の反映。これから保存する予約は定期取得した番組表に合わせ、保存済みの分は翌日に局・日の番組表を取り直す。

export type FetchDay = typeof fetchDatePrograms

/** 放送日の翌日のこの時刻を過ぎたら、照合と再試行をする。 */
const VERIFY_HOUR = 12
/** これより古い回は、照合も再試行もしない（番組表を残す期間とタイムフリーの期間の内側）。 */
export const FOLLOW_UP_LIMIT_MS = 7 * 86_400_000

/** 照合・再試行を始める時刻。同じ日の番組は同じ時刻になるので、番組表の取得は局・日ごとに 1 回で済む。 */
export function verifyTime(ft: string): Date {
  const date = guideDate(ft)
  return new Date(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)) + 1, VERIFY_HOUR)
}

/** 失敗した回を今もう一度試すか。放送日の翌日の昼から、1 日 1 回。 */
export function isRetryDue(ft: string, failedAt: number, now: Date): boolean {
  const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), VERIFY_HOUR)
  if (now < noon) noon.setDate(noon.getDate() - 1)
  return now >= verifyTime(ft) && failedAt < noon.getTime()
}

/** radiko の番組表の日付（5 時区切り）。ft は YYYYMMDDHHMMSS。 */
export function guideDate(ft: string): string {
  const day = new Date(Number(ft.slice(0, 4)), Number(ft.slice(4, 6)) - 1, Number(ft.slice(6, 8)))
  if (Number(ft.slice(8, 10)) < 5) day.setDate(day.getDate() - 1)
  return ymd(day)
}

function ymd(d: Date): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

function nextDate(date: string): string {
  return ymd(new Date(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)) + 1))
}

/**
 * 予約の局・日の番組表を取り直す。notBefore 以降に取得済みなら取得しない（同じ局・日の予約で使い回す）。
 * 取得できなければ false。
 */
export async function refreshStationDay(
  db: DB,
  res: Pick<ReservationRow, 'station_id' | 'area_id' | 'ft'>,
  notBefore: Date,
  opts: { fetch?: FetchDay; now?: Date } = {},
): Promise<boolean> {
  const date = guideDate(res.ft)
  const checked = db
    .prepare('SELECT checked_at FROM guide_checks WHERE station_id = ? AND date = ?')
    .get(res.station_id, date) as { checked_at: number } | undefined
  if (checked && checked.checked_at >= notBefore.getTime()) return true
  try {
    const programs = await (opts.fetch ?? fetchDatePrograms)(res.station_id, date, res.area_id)
    if (programs.length === 0) return false
    db.transaction(() => {
      db.prepare("DELETE FROM programs WHERE source = 'radiko' AND station_id = ? AND ft >= ? AND ft < ?").run(
        res.station_id,
        `${date}050000`,
        `${nextDate(date)}050000`,
      )
      upsertPrograms(db, programs)
      db.prepare(
        `INSERT INTO guide_checks (station_id, date, checked_at) VALUES (?, ?, ?)
         ON CONFLICT(station_id, date) DO UPDATE SET checked_at = excluded.checked_at`,
      ).run(res.station_id, date, (opts.now ?? new Date()).getTime())
    })()
    return true
  } catch (error) {
    logger.warn(
      `番組表の取り直しに失敗 radiko/${res.station_id}/${date}`,
      error instanceof Error ? error.message : String(error),
    )
    return false
  }
}

/**
 * 予約した回にあたる、番組表の今の番組。無ければ null。
 * 番組 ID は (1)(2) に分けた番組で共通になるため、番組名も合うものを先に探し、
 * 番組 ID だけで決めるのは、その日にその番組 ID が1つのときだけにする。
 */
export function findScheduledProgram(
  db: DB,
  res: Pick<ReservationRow, 'station_id' | 'program_id' | 'ft' | 'title'>,
  programs: readonly Program[] = listPrograms(db, { source: 'radiko' }),
): Program | null {
  const date = guideDate(res.ft)
  const day = programs.filter((p) => p.stationId === res.station_id && guideDate(p.ft) === date)
  const sameId = res.program_id === '' ? [] : day.filter((p) => p.programId === res.program_id)
  return (
    day.find((p) => p.ft === res.ft && p.title === res.title) ??
    sameId.find((p) => p.title === res.title) ??
    day.find((p) => p.ft === res.ft) ??
    (sameId.length === 1 ? sameId[0] : undefined) ??
    day.find((p) => p.title === res.title) ??
    null
  )
}

/**
 * まだ保存していない radiko の予約の放送時刻を、保存済みの番組表に合わせる（通信はしない）。
 * 手動の予約はキーワード照合を通らないため、ここで合わせる。直した件数を返す。
 */
export function syncReservationTimes(db: DB): number {
  const programs = listPrograms(db, { source: 'radiko' })
  let moved = 0
  for (const r of listReservations(db)) {
    if (r.source !== 'radiko' || r.status !== 'pending') continue
    const program = findScheduledProgram(db, r, programs)
    if (!program || (program.ft === r.ft && program.to === r.to_time)) continue
    updateReservationTimes(db, r.id, program.ft, program.to)
    moved++
    logger.info(`放送時刻の変更を反映 radiko/${r.station_id}「${r.title}」`, {
      before: `${r.ft}-${r.to_time}`,
      after: `${program.ft}-${program.to}`,
    })
  }
  return moved
}

/** 番組表を取り直して、予約の放送時刻を今の時刻に合わせた予約を返す。取得できなければ元のまま。 */
export async function followSchedule(
  db: DB,
  res: ReservationRow,
  notBefore: Date,
  opts: { fetch?: FetchDay; now?: Date } = {},
): Promise<ReservationRow> {
  if (!(await refreshStationDay(db, res, notBefore, opts))) return res
  const program = findScheduledProgram(db, res)
  if (!program || (program.ft === res.ft && program.to === res.to_time)) return res
  updateReservationTimes(db, res.id, program.ft, program.to)
  return { ...res, ft: program.ft, to_time: program.to }
}
