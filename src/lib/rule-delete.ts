import {
  cancelReservation,
  deleteKeyword,
  listKeywords,
  listPrograms,
  listReservations,
  retagReservationKeyword,
  type DB,
  type ReservationRow,
} from './db'
import { matchProgram } from './matcher'
import type { Program, Source } from './types'

/** 番組表に残っていない予約は、予約の内容だけで照合する。 */
function programOf(r: ReservationRow): Program {
  return {
    source: r.source as Source,
    stationId: r.station_id,
    stationName: r.station_name,
    areaId: r.area_id,
    programId: r.program_id,
    ft: r.ft,
    to: r.to_time,
    durationSec: 0,
    title: r.title,
    performersText: '',
    description: '',
    info: '',
    performers: [],
  }
}

/**
 * キーワードをまとめて削除する。cancel なら、削除するキーワードで登録した予約も取り消す（取り消した予約を返す）。
 */
export function deleteRules(db: DB, ids: readonly number[], opts: { cancel: boolean }): ReservationRow[] {
  return db.transaction(() => {
    const canceled = releaseReservations(db, ids, opts)
    for (const id of ids) deleteKeyword(db, id)
    return canceled
  })()
}

/**
 * 削除・無効にするキーワードで登録した予約を手放す。cancel なら取り消す（取り消した予約を返す）。
 * 残る有効なキーワードにも一致する番組の予約は取り消さず、そのキーワードに付け替える。
 * キーワードを書き換える前に呼ぶ（予約との対応は今の文言で調べる）。
 */
export function releaseReservations(db: DB, ids: readonly number[], opts: { cancel: boolean }): ReservationRow[] {
  return db.transaction(() => {
    const keywords = listKeywords(db)
    const removed = new Set(keywords.filter((k) => ids.includes(k.id)).map((k) => k.keyword))
    const remaining = keywords.filter((k) => !ids.includes(k.id))
    const programs = new Map(listPrograms(db).map((p) => [`${p.source}|${p.stationId}|${p.ft}|${p.title}`, p]))
    const canceled: ReservationRow[] = []
    for (const r of listReservations(db)) {
      if (r.matched_field === 'manual' || !removed.has(r.matched_keyword)) continue
      if (r.status !== 'pending' && r.status !== 'recording' && r.status !== 'failed') continue
      const program = programs.get(`${r.source}|${r.station_id}|${r.ft}|${r.title}`) ?? programOf(r)
      const [other] = matchProgram(program, remaining)
      if (other) {
        retagReservationKeyword(db, {
          source: program.source,
          stationId: r.station_id,
          ft: r.ft,
          title: r.title,
          matchedKeyword: other.keyword.keyword,
          matchedField: other.field,
        })
      } else if (opts.cancel && cancelReservation(db, r.id)) {
        canceled.push(r)
      }
    }
    return canceled
  })()
}
