import { loadConfig } from '@/lib/config'
import { getKeyStationIds, getKeywordProgramStations, listKeywords, listReservations } from '@/lib/db'
import { frozenProgramWeeks, localNowStamp, withFallbackStationHistory } from '@/lib/key-station-reservations'
import { searchPrograms } from '@/lib/program-search'
import { getDb } from '@/lib/server-db'
import { getStationCatalog } from '@/lib/station-catalog'
import { SearchRegisterPreview } from './SearchRegisterPreview'

/** 検索条件（URL のクエリ）。番組検索と、初回の設定のキーワード登録で共通。 */
export interface PreviewParams {
  q?: string | string[]
  station?: string | string[]
  day?: string | string[]
  startTime?: string
  endTime?: string
  preferKeyStation?: string
}

export function previewQuery(params: PreviewParams): string {
  return (Array.isArray(params.q) ? params.q[0] : (params.q ?? '')).trim()
}

function toList(value: string | string[] | undefined): string[] {
  return Array.isArray(value) ? value : value ? [value] : []
}

function reservedKey(source: string, stationId: string, ft: string, title: string): string {
  return `${source}|${stationId}|${ft}|${title}`
}

/** 現在時刻を YYYYMMDDHHMMSS（ローカル=JST 前提）で。番組の過去/未来判定に使う。 */
function nowStamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** キーワードの登録カードと、一致する番組のプレビュー。returnTo は再検索で戻る画面。 */
export async function KeywordPreview({
  params,
  returnTo,
  emptyMessage,
}: {
  params: PreviewParams
  returnTo: 'search' | 'setup'
  emptyMessage?: string
}) {
  const q = previewQuery(params)
  if (!q) return null

  const stations = toList(params.station)
    .map((s) => s.trim())
    .filter(Boolean)
  const days = toList(params.day)
    .map(Number)
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  const startTime = typeof params.startTime === 'string' ? params.startTime : ''
  const endTime = typeof params.endTime === 'string' ? params.endTime : ''
  const preferKeyStation = params.preferKeyStation === '1'

  const db = getDb()
  const hits = searchPrograms(db, q, stations)
  const reservedKeys = listReservations(db).map((r) => reservedKey(r.source, r.station_id, r.ft, r.title))
  // 登録カードの「対象局」チェックボックス用（カタログは24hキャッシュ）。
  const catalog = await getStationCatalog()
  const keyStationIds = [
    ...new Set([
      ...getKeyStationIds(db),
      ...catalog
        .filter((region) => region.regionName.includes('関東') || region.regionId === 'kanto')
        .flatMap((region) => region.stations.map((station) => station.id)),
    ]),
  ]
  const existing = listKeywords(db).find((keyword) => keyword.keyword === q)
  const fixedStations = existing?.preferKeyStation
    ? withFallbackStationHistory(db, existing.id, getKeywordProgramStations(db, existing.id))
    : []
  const frozenWeeks = existing?.preferKeyStation ? frozenProgramWeeks(db, existing.id, localNowStamp()) : []
  let nhkServices: string[] = []
  try {
    nhkServices = loadConfig().nhk.services
  } catch {
    nhkServices = []
  }

  return (
    <SearchRegisterPreview
      key={JSON.stringify([q, stations, days, startTime, endTime, preferKeyStation])}
      returnTo={returnTo}
      emptyMessage={emptyMessage}
      q={q}
      stations={stations}
      initialDays={days}
      initialStartTime={startTime}
      initialEndTime={endTime}
      initialPreferKeyStation={preferKeyStation}
      keyStationIds={keyStationIds}
      fixedStations={fixedStations}
      frozenWeeks={frozenWeeks}
      hits={hits}
      reservedKeys={reservedKeys}
      now={nowStamp()}
      catalog={catalog}
      nhkServices={nhkServices}
    />
  )
}
