import { XMLParser } from 'fast-xml-parser'
import type { Program, Station } from '../lib/types'
import { decodeCharRefs, htmlToText } from '../lib/text'

// radiko 番組表は認証不要の公開 API（XML）。録音は別ツールに委譲するためここでは扱わない。
const STATION_LIST_URL = 'https://radiko.jp/v3/station/region/full.xml'
const weeklyUrl = (stationId: string): string =>
  `https://radiko.jp/v3/program/station/weekly/${encodeURIComponent(stationId)}.xml`

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: true,
  trimValues: true,
})

type XmlNode = Record<string, unknown>

function asArray(value: unknown): XmlNode[] {
  if (value == null) return []
  return (Array.isArray(value) ? value : [value]) as XmlNode[]
}

function str(node: XmlNode, key: string): string {
  const value = node[key]
  // パーサは &#43; のような数値の文字参照を戻さないので、ここで戻す。
  return value == null ? '' : decodeCharRefs(String(value))
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': 'hinaroku/0.1 (personal use)' } })
  if (!res.ok) throw new Error(`radiko の取得に失敗: ${res.status} ${res.statusText} (${url})`)
  return res.text()
}

/** region/full.xml を Station[] に変換（純関数。テスト・オフライン利用可） */
export function parseStations(xmlText: string): Station[] {
  const root = parser.parse(xmlText) as XmlNode
  const region = (root.region ?? {}) as XmlNode
  const stations: Station[] = []
  for (const stationsNode of asArray(region.stations)) {
    // region/full.xml では各 stations ノードが area_id 属性を持つ。station 側に area_id が
    // 無い場合はブロックの属性から補完し、局→エリアの対応を確実に取る。
    const areaIdOfBlock = str(stationsNode, '@_area_id')
    for (const s of asArray(stationsNode.station)) {
      const stationAreaId = str(s, 'area_id')
      stations.push({
        id: str(s, 'id'),
        name: str(s, 'name'),
        areaId: stationAreaId || areaIdOfBlock,
        areafree: str(s, 'areafree') === '1',
        timefree: str(s, 'timefree') === '1',
      })
    }
  }
  return stations
}

/** 全国の放送局一覧を取得（region/full.xml） */
export async function fetchStations(): Promise<Station[]> {
  return parseStations(await fetchText(STATION_LIST_URL))
}

export interface StationCatalogEntry {
  id: string
  name: string
  /** よみ（検索・並びの補助）。無ければ空。 */
  ruby: string
}

/** エリア(region)ごとの放送局グループ。UI のエリア別チェックボックスに使う。 */
export interface StationRegion {
  regionId: string
  regionName: string
  stations: StationCatalogEntry[]
}

/**
 * region/full.xml を「エリア(region)別の局一覧」に変換する純関数。
 * region/full.xml は各 <stations> が region_id/region_name を持ち、配下に <station> が並ぶ。
 * 局IDの重複（末尾の「全国」ブロックが各地域局を再掲するなど）は最初に現れたエリアを優先し、
 * 重複で空になったエリアグループは落とす。
 */
export function parseStationCatalog(xmlText: string): StationRegion[] {
  const root = parser.parse(xmlText) as XmlNode
  const region = (root.region ?? {}) as XmlNode
  const seen = new Set<string>()
  const groups: StationRegion[] = []
  for (const stationsNode of asArray(region.stations)) {
    const regionId = str(stationsNode, '@_region_id')
    const regionName = str(stationsNode, '@_region_name')
    const stations: StationCatalogEntry[] = []
    for (const s of asArray(stationsNode.station)) {
      const id = str(s, 'id')
      if (!id || seen.has(id)) continue
      seen.add(id)
      stations.push({ id, name: str(s, 'name'), ruby: str(s, 'ruby') })
    }
    if (stations.length > 0) groups.push({ regionId, regionName, stations })
  }
  return groups
}

/** 全国の放送局をエリア別に取得（region/full.xml）。 */
export async function fetchStationCatalog(): Promise<StationRegion[]> {
  return parseStationCatalog(await fetchText(STATION_LIST_URL))
}

/** 局ID→area_id の対応表を作る。同じ局が複数エリアに現れる場合は最初のエリアを採る。 */
export function buildStationAreaMap(stations: readonly Station[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const s of stations) {
    if (s.id && s.areaId && !map.has(s.id)) map.set(s.id, s.areaId)
  }
  return map
}

function toProgram(stationId: string, stationName: string, areaId: string, prog: XmlNode): Program {
  const tagNode = (prog.tag ?? {}) as XmlNode
  const performers = asArray(tagNode.item)
    .map((item) => str(item, 'name'))
    .filter((name) => name.length > 0)

  const url = str(prog, 'url')
  return {
    source: 'radiko',
    stationId,
    stationName,
    areaId,
    programId: str(prog, '@_id'),
    ft: str(prog, '@_ft'),
    to: str(prog, '@_to'),
    durationSec: Number(str(prog, '@_dur')) || 0,
    title: str(prog, 'title'),
    performersText: str(prog, 'pfm'),
    description: htmlToText(str(prog, 'desc')),
    info: htmlToText(str(prog, 'info')),
    performers,
    url: url || undefined,
  }
}

/**
 * weekly 番組表 XML を Program[] に変換（純関数。テスト・オフライン利用可）。
 * weekly XML は area_id を持たないため、局→エリアの対応表(areaMap)を渡すと各番組に areaId を付与する。
 * 対応表に無い局は空文字（＝実行機の現在エリア扱い）。
 */
export function parseWeeklyPrograms(xmlText: string, areaMap?: ReadonlyMap<string, string>): Program[] {
  const root = parser.parse(xmlText) as XmlNode
  const radiko = (root.radiko ?? {}) as XmlNode
  const stationsNode = (radiko.stations ?? {}) as XmlNode
  const programs: Program[] = []
  for (const station of asArray(stationsNode.station)) {
    const stationId = str(station, '@_id')
    const stationName = str(station, 'name')
    const areaId = areaMap?.get(stationId) ?? ''
    for (const progs of asArray(station.progs)) {
      for (const prog of asArray(progs.prog)) {
        programs.push(toProgram(stationId, stationName, areaId, prog))
      }
    }
  }
  return programs
}

/** 指定局の週間番組表を取得。areaMap を渡すとエリアフリー録音用に areaId を付与する。 */
export async function fetchWeeklyPrograms(
  stationId: string,
  areaMap?: ReadonlyMap<string, string>,
): Promise<Program[]> {
  return parseWeeklyPrograms(await fetchText(weeklyUrl(stationId)), areaMap)
}

/** ある都道府県（JP01〜JP47）で聴ける放送局。 */
export interface AreaStation {
  id: string
  name: string
  /** タイムフリー（放送後の保存）に対応しているか。 */
  timefree: boolean
}

/** station/list/JPxx.xml を AreaStation[] に変換する（純関数）。 */
export function parseAreaStations(xmlText: string): AreaStation[] {
  const root = parser.parse(xmlText) as XmlNode
  const stationsNode = (root.stations ?? {}) as XmlNode
  return asArray(stationsNode.station)
    .map((s) => ({ id: str(s, 'id'), name: str(s, 'name'), timefree: str(s, 'timefree') === '1' }))
    .filter((s) => s.id !== '')
}

export async function fetchAreaStations(areaId: string): Promise<AreaStation[]> {
  return parseAreaStations(await fetchText(`https://radiko.jp/v3/station/list/${encodeURIComponent(areaId)}.xml`))
}

/** 指定局の 1 日分（5 時〜翌 5 時）の番組表。date は YYYYMMDD。過去はタイムフリーの期間も取得できる。 */
export async function fetchDatePrograms(stationId: string, date: string, areaId: string): Promise<Program[]> {
  const url = `https://radiko.jp/v3/program/station/date/${encodeURIComponent(date)}/${encodeURIComponent(stationId)}.xml`
  return parseWeeklyPrograms(await fetchText(url), new Map([[stationId, areaId]]))
}

/** 接続元の地域（radiko が判定する area_id。例: JP13）。判定できなければ null。 */
export async function fetchHomeAreaId(): Promise<string | null> {
  return (await fetchText('https://radiko.jp/area')).match(/class="(JP\d+)"/)?.[1] ?? null
}
