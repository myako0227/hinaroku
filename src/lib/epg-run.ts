import { buildStationAreaMap, fetchDatePrograms, fetchStations, fetchWeeklyPrograms } from '../epg/radiko'
import type { Config } from './config'
import {
  clearHistoryCoverage,
  getHistoryCoveredAt,
  getStationFailedAt,
  getStationFetchedAt,
  listEnabledKeywords,
  prunePrograms,
  recordEpgFetch,
  recordHistoryCovered,
  recordStationFailure,
  recordStationFetch,
  upsertPrograms,
  setKeyStationIds,
  type DB,
} from './db'
import { guideDates } from './guide'
import { hasAreaFreePlan, listenableStationIds, timefreePastDays } from './listenable'
import { logger } from './logger'
import type { Program } from './types'
import { isKantoArea } from './program-station-policy'

// 番組表(EPG)の取得を「1日1回」に絞りつつ、キーワードの有無に関係なく programs テーブルへ保存する層。
// バッチ（頻繁に起動して録音を回す）から呼ばれるが、EPG の再取得だけは前回成功から一定時間空くまでスキップする。

/** EPG を再取得する最小間隔（時間）。前回成功からこの時間内なら取得をスキップ＝実質1日1回。 */
export const EPG_MIN_INTERVAL_HOURS = 24
/** 週間番組表に含まれる過去の日数。これより前は 1 日ずつ取得する。 */
const WEEKLY_PAST_DAYS = 7
/** タイムフリーで遡れる日数より、余分に番組表を残す日数。 */
const RETENTION_MARGIN_DAYS = 1
/** 1 ソースぶんの取得結果。 */
export interface EpgSourceResult {
  /** 実際に取得しに行ったか（false＝24h 以内に取得済みでスキップ） */
  refreshed: boolean
  /** 取得できた番組数（スキップ時は 0） */
  programs: number
  /** 取得が成功したか（局/エリア単位の失敗が1つでもあれば false） */
  ok: boolean
  /** 失敗要約（成功・スキップ時は空） */
  error: string
}

export interface RefreshEpgResult {
  radiko: EpgSourceResult
}

const SKIPPED: EpgSourceResult = { refreshed: false, programs: 0, ok: true, error: '' }

/** 取得対象が無いとき（有効なキーワードが無い）の要約。 */
export const RADIKO_NO_TARGET_ERROR = 'radiko の取得対象のキーワードがありません'

/** 放送局の番組表を同時に取得する数。全国約110局でも十数秒で終わる。 */
const FETCH_CONCURRENCY = 8

/** items を最大 FETCH_CONCURRENCY 件ずつ同時に処理する。task は例外を投げないこと。 */
async function forEachConcurrently<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  const workers = Array.from({ length: Math.min(FETCH_CONCURRENCY, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item)
  })
  await Promise.all(workers)
}

/** Date を YYYYMMDDHHMMSS（ローカル=JST 前提）に。 */
function stampFromDate(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** 取得に失敗した局を、次に試すまでの間隔。 */
const FAILED_RETRY_INTERVAL_MS = 3_600_000

/** 番組表が無いか、前回の取得から EPG_MIN_INTERVAL_HOURS 以上たった局。 */
function staleStations(db: DB, stationIds: readonly string[], now: Date): string[] {
  const todayStart = `${stampFromDate(now).slice(0, 8)}000000`
  const stored = db.prepare("SELECT 1 FROM programs WHERE source = 'radiko' AND station_id = ? AND ft >= ? LIMIT 1")
  const freshAfter = now.getTime() - EPG_MIN_INTERVAL_HOURS * 3_600_000
  return stationIds.filter((id) => getStationFetchedAt(db, id) <= freshAfter || !stored.get(id, todayStart))
}

/**
 * 定期取得の対象局＝有効キーワードの対象局。対象局を指定しないキーワードが1つでもあれば、聴ける全局。
 */
async function radikoStationsToFetch(db: DB, areaFree: boolean): Promise<string[]> {
  const keywords = listEnabledKeywords(db)
  if (keywords.some((kw) => kw.stations.length === 0)) return listenableStationIds(areaFree)
  return [...new Set(keywords.flatMap((kw) => kw.stations.map((s) => s.trim())).filter(Boolean))]
}

/** エリアフリー・キー局優先では全国局一覧から局→エリア対応表を作る（失敗時は前回の関東局情報を使う）。 */
async function loadAreaMap(
  db: DB,
  config: Config,
  areaFree: boolean,
  preferKeyStation = false,
): Promise<ReadonlyMap<string, string> | undefined> {
  const needed =
    areaFree || config.radiko.area_free || preferKeyStation || listEnabledKeywords(db).some((kw) => kw.preferKeyStation)
  if (!needed) return undefined
  try {
    const stations = await fetchStations()
    setKeyStationIds(
      db,
      stations.filter((station) => isKantoArea(station.areaId)).map((station) => station.id),
    )
    return buildStationAreaMap(stations)
  } catch (error) {
    logger.error(
      'radiko 全国局一覧の取得に失敗。今回のエリア情報なしで続行します。',
      error instanceof Error ? error.message : String(error),
    )
    return undefined
  }
}

/** 過去分が途切れずに残っているか。週間番組表の範囲を超えて間が空くと、抜けた日ができる。 */
function hasPastCoverage(db: DB, stationId: string, now: Date): boolean {
  return now.getTime() - getHistoryCoveredAt(db, stationId) <= WEEKLY_PAST_DAYS * 86_400_000
}

/** 週間番組表より前の日の番組表を取得して保存する。1 日でも失敗したら例外にして、そろったことにしない。 */
async function fetchPastPrograms(
  db: DB,
  stationId: string,
  areaId: string,
  pastDays: number,
  now: Date,
): Promise<void> {
  const programs: Program[] = []
  for (const date of guideDates(now, pastDays).slice(0, pastDays - WEEKLY_PAST_DAYS + 1)) {
    programs.push(...(await fetchDatePrograms(stationId, date, areaId)))
  }
  upsertPrograms(db, programs)
  recordHistoryCovered(db, stationId, now)
}

/** 取得できた局の今日以降の番組を置き換え、局ごとの取得日時を残す。時刻が変わった番組の古い情報を残さない。 */
function replaceStationPrograms(db: DB, stationIds: readonly string[], programs: Program[], now: Date): number {
  return db.transaction(() => {
    const todayStart = `${stampFromDate(now).slice(0, 8)}000000`
    const remove = db.prepare("DELETE FROM programs WHERE source = 'radiko' AND station_id = ? AND ft >= ?")
    for (const stationId of stationIds) {
      remove.run(stationId, todayStart)
      recordStationFetch(db, stationId, now)
      if (hasPastCoverage(db, stationId, now)) recordHistoryCovered(db, stationId, now)
    }
    return upsertPrograms(db, programs)
  })()
}

/**
 * キーワードの確認・登録用。対象局のうち、番組表が無いか、前回の取得から EPG_MIN_INTERVAL_HOURS 以上たった局だけを
 * 取得して保存する。stationIds が空なら聴ける全局が対象。定期取得の「取得済み」記録は変えない。
 * includePast は、30 日プランなら週間番組表より前の日も取得する（局ごとに日数分の通信になる）。
 * 戻り値は取得に失敗した局の数。
 */
export async function fetchStaleRadikoStations(
  db: DB,
  config: Config,
  stationIds: readonly string[] = [],
  opts: {
    preferKeyStation?: boolean
    now?: Date
    areaFree?: boolean
    includePast?: boolean
    /** タイムフリーで遡れる日数。省略時は設定から判定する。 */
    pastDays?: number
  } = {},
): Promise<number> {
  const now = opts.now ?? new Date()
  const areaFree = opts.areaFree ?? hasAreaFreePlan(db)
  const targets = stationIds.length > 0 ? stationIds : await listenableStationIds(areaFree)
  const pastDays = opts.includePast ? (opts.pastDays ?? timefreePastDays(db)) : 0
  const needsPast = (id: string): boolean => pastDays > WEEKLY_PAST_DAYS && !hasPastCoverage(db, id, now)
  const fresh = new Set(staleStations(db, targets, now))
  const stale = targets.filter((id) => fresh.has(id) || needsPast(id))
  if (stale.length === 0) return 0

  const areaMap = await loadAreaMap(db, config, areaFree, opts.preferKeyStation)
  let failed = 0
  await forEachConcurrently(stale, async (stationId) => {
    try {
      replaceStationPrograms(db, [stationId], await fetchWeeklyPrograms(stationId, areaMap), now)
      if (needsPast(stationId)) {
        await fetchPastPrograms(db, stationId, areaMap?.get(stationId) ?? '', pastDays, now)
      }
    } catch (error) {
      failed++
      recordStationFailure(db, stationId, now)
      logger.error(`radiko ${stationId} の取得に失敗`, error instanceof Error ? error.message : String(error))
    }
  })
  return failed
}

async function refreshRadiko(
  db: DB,
  config: Config,
  now: Date,
  force: boolean,
  areaFree: boolean,
  allStations: boolean,
): Promise<EpgSourceResult> {
  let targetStations: string[]
  try {
    targetStations = allStations ? await listenableStationIds(areaFree) : await radikoStationsToFetch(db, areaFree)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error('radiko の取得対象局を決められません', message)
    return { refreshed: false, programs: 0, ok: false, error: message }
  }
  if (targetStations.length === 0) {
    logger.info(RADIKO_NO_TARGET_ERROR)
    return { refreshed: false, programs: 0, ok: false, error: RADIKO_NO_TARGET_ERROR }
  }

  // 取得済みの局は飛ばし、失敗した局は間隔をあけて試し直す。
  let waiting = 0
  if (!force) {
    const stale = staleStations(db, targetStations, now)
    targetStations = stale.filter((id) => now.getTime() - getStationFailedAt(db, id) >= FAILED_RETRY_INTERVAL_MS)
    waiting = stale.length - targetStations.length
    if (targetStations.length === 0) return SKIPPED
  }

  const areaMap = await loadAreaMap(db, config, areaFree)

  const collected: Program[] = []
  const errors: string[] = []
  const fetchedStations: string[] = []
  await forEachConcurrently(targetStations, async (stationId) => {
    try {
      const programs = await fetchWeeklyPrograms(stationId, areaMap)
      for (const program of programs) collected.push(program)
      fetchedStations.push(stationId)
      logger.info(`radiko ${stationId}`, { programs: programs.length })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      errors.push(`${stationId}: ${msg}`)
      recordStationFailure(db, stationId, now)
      logger.error(`radiko ${stationId} の取得に失敗`, msg)
    }
  })
  const saved = replaceStationPrograms(db, fetchedStations, collected, now)
  const result = {
    refreshed: true,
    programs: saved,
    ok: errors.length === 0 && waiting === 0,
    error: errors.join(' / ').slice(0, 300),
  }
  recordEpgFetch(db, 'radiko', result)
  return result
}

/**
 * radiko の番組表（NHK AM・FM を含む）を必要なら取得して programs テーブルへ保存し、古い回を掃除する。
 * 局ごとに、前回の取得から EPG_MIN_INTERVAL_HOURS 未満ならスキップ（force=true で強制取得）。
 * キーワード照合や予約はここでは行わない（呼び出し側が保存済み EPG を使う）。
 */
export async function refreshEpg(
  db: DB,
  config: Config,
  opts: {
    force?: boolean
    now?: Date
    /** キーワードに関係なく、聴ける全局を取得する（番組検索用）。 */
    allStations?: boolean
    /** エリアフリー契約の有無。省略時は設定から判定する。 */
    areaFree?: boolean
    /** タイムフリーで遡れる日数。省略時は設定から判定する。 */
    pastDays?: number
  } = {},
): Promise<RefreshEpgResult> {
  const now = opts.now ?? new Date()
  const areaFree = opts.areaFree ?? hasAreaFreePlan(db)
  const radiko = await refreshRadiko(db, config, now, opts.force ?? false, areaFree, opts.allStations ?? false)

  // タイムフリー窓を過ぎた古い回を掃除（DB の肥大化防止）。
  const pastDays = opts.pastDays ?? timefreePastDays(db)
  if (pastDays <= WEEKLY_PAST_DAYS) clearHistoryCoverage(db)
  const cutoff = new Date(now)
  cutoff.setDate(now.getDate() - pastDays - RETENTION_MARGIN_DAYS)
  const pruned = prunePrograms(db, stampFromDate(cutoff))
  if (pruned > 0) logger.info(`programs prune`, { removed: pruned })

  return { radiko }
}
