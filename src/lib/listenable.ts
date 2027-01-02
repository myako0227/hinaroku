import { setAvailableStations } from './station-availability'
import { logger } from './logger'
import { fetchAreaStations, fetchHomeAreaId, fetchStations } from '../epg/radiko'
import { loadSecrets } from './config'
import { getSavedRadikoPlan, type DB } from './db'
import { effectiveRadikoPlan, planHasAreaFree, planPastDays, type RadikoPlan } from './radiko-plan'

/** 今の契約プラン。認証情報を読めないときは無料として扱う。 */
function currentPlan(db: DB): RadikoPlan {
  try {
    const { mail, password } = loadSecrets().radiko
    return effectiveRadikoPlan(getSavedRadikoPlan(db), Boolean(mail && password))
  } catch {
    return 'free'
  }
}

/** 契約プランがエリアフリーを含むか。 */
export function hasAreaFreePlan(db: DB): boolean {
  return planHasAreaFree(currentPlan(db))
}

/** 今の契約プランでタイムフリーを遡れる日数。 */
export function timefreePastDays(db: DB): number {
  return planPastDays(currentPlan(db))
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
