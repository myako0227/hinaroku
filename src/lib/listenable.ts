import { setAvailableStations } from './station-availability'
import { logger } from './logger'
import { fetchAreaStations, fetchHomeAreaId, fetchStations } from '../epg/radiko'
import { loadSecrets } from './config'
import { getSavedRadikoPlan, type DB } from './db'
import { effectiveRadikoPlan, planHasAreaFree } from './radiko-plan'

/** 契約プランがエリアフリーを含むか。認証情報を読めないときは無しとして扱う。 */
export function hasAreaFreePlan(db: DB): boolean {
  try {
    const { mail, password } = loadSecrets().radiko
    return planHasAreaFree(effectiveRadikoPlan(getSavedRadikoPlan(db), Boolean(mail && password)))
  } catch {
    return false
  }
}

/**
 * 今のプランで聴ける局を保存し直す（起動時・定期実行・プランの変更時）。
 * 地域を判定できないときは、前の値のままにする。
 */
export async function syncStationLimit(db: DB): Promise<void> {
  if (hasAreaFreePlan(db)) {
    setAvailableStations(db, null)
    return
  }
  try {
    setAvailableStations(db, await listenableStationIds(false))
  } catch (error) {
    logger.warn('聴ける放送局を確認できません', error instanceof Error ? error.message : String(error))
  }
}

/** 聴ける放送局のID。エリアフリーなら全国、無ければ接続元の地域（radiko が IP アドレスから判定）の局。 */
export async function listenableStationIds(areaFree: boolean): Promise<string[]> {
  if (areaFree) return [...new Set((await fetchStations()).map((station) => station.id))]
  const areaId = await fetchHomeAreaId()
  if (!areaId) throw new Error('radiko の聴取地域を判定できません')
  return (await fetchAreaStations(areaId)).map((station) => station.id)
}
