// 今の契約プランで聴ける放送局。エリアフリーが無いときは、お住まいの地域の局だけを保存しておく。
// 照合・予約・録音はこの値を読むだけにする（通信しない）。更新は syncStationLimit（listenable.ts）。

import { getSetting, setSetting, type DB } from './db'

const KEY = 'available_station_ids'

/** 聴ける局を保存する。null は制限なし（エリアフリー）。 */
export function setAvailableStations(db: DB, stationIds: readonly string[] | null): void {
  setSetting(db, KEY, stationIds ? JSON.stringify(stationIds) : '')
}

/** 聴ける局のID。null は制限なし（エリアフリー、またはまだ分からない）。 */
export function getAvailableStations(db: DB): string[] | null {
  const value = getSetting(db, KEY)
  if (!value) return null
  return JSON.parse(value) as string[]
}

/** 予約・録音できる局かを判定する関数を返す。radiko 以外は常にできる。 */
export function stationFilter(db: DB): (source: string, stationId: string) => boolean {
  const ids = getAvailableStations(db)
  if (!ids) return () => true
  const set = new Set(ids)
  return (source, stationId) => source !== 'radiko' || set.has(stationId)
}
