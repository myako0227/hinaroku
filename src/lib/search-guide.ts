import type { Config } from './config'
import { listKeywords, type DB } from './db'
import { fetchStaleRadikoStations } from './epg-run'
import { timefreePastDays } from './listenable'
import { getAvailableStations } from './station-availability'

/** 週間番組表で足りるプランの日数。 */
const WEEKLY_PAST_DAYS = 7

/**
 * 番組検索の前に、30 日プランなら対象局の過去分の番組表を取得する。
 * 対象局は、検索で指定した局、無ければ同じ言葉の登録キーワードの対象局。局の指定が無ければ何もしない
 * （全局の取得は「番組表取得」で行う）。戻り値は取得に失敗した局の数。
 */
export async function fetchPastForSearch(
  db: DB,
  config: Config,
  query: string,
  stations: readonly string[],
  opts: { areaFree?: boolean; pastDays?: number; now?: Date } = {},
): Promise<number> {
  const pastDays = opts.pastDays ?? timefreePastDays(db)
  if (pastDays <= WEEKLY_PAST_DAYS) return 0
  const keyword = listKeywords(db).find((k) => k.keyword === query)
  const available = getAvailableStations(db)
  const targets = (stations.length > 0 ? stations : (keyword?.stations ?? [])).filter(
    (id) => !available || available.includes(id),
  )
  if (targets.length === 0) return 0
  return fetchStaleRadikoStations(db, config, targets, {
    ...opts,
    pastDays,
    includePast: true,
    preferKeyStation: keyword?.preferKeyStation,
  })
}
