import { fetchStationCatalog, type StationRegion } from '../epg/radiko'
import { hasAreaFreePlan, listenableStationIds } from './listenable'
import { logger } from './logger'
import { cached } from './radiko-cache'
import { getDb } from './server-db'

// radiko の全国局一覧（region/full.xml）は変化が少ないので、サーバプロセス内で一定時間キャッシュする。
// キーワード追加画面のエリア別チェックボックスに使う。取得失敗時は古いキャッシュ（無ければ空）で耐える。
const CACHE_TTL_MS = 24 * 3600 * 1000

let cache: { at: number; data: StationRegion[] } | null = null

async function getFullCatalog(now: number): Promise<StationRegion[]> {
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.data
  try {
    const data = await fetchStationCatalog()
    cache = { at: now, data }
    return data
  } catch (error) {
    logger.error('radiko 局カタログの取得に失敗', error instanceof Error ? error.message : String(error))
    return cache?.data ?? []
  }
}

/**
 * 聴ける放送局だけのエリア別カタログ（エリアフリーなら全国）。
 * 聴取地域を判定できないときは全国を返す。
 */
export async function getStationCatalog(now: number = Date.now()): Promise<StationRegion[]> {
  const catalog = await getFullCatalog(now)
  if (hasAreaFreePlan(getDb())) return catalog
  try {
    const ids = new Set(await cached('listenable', CACHE_TTL_MS, () => listenableStationIds(false)))
    return catalog
      .map((region) => ({ ...region, stations: region.stations.filter((station) => ids.has(station.id)) }))
      .filter((region) => region.stations.length > 0)
  } catch (error) {
    logger.warn('聴取地域の局を取得できません', error instanceof Error ? error.message : String(error))
    return catalog
  }
}
