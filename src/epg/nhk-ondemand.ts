// NHK らじる★らじる「聴き逃し」（ラジオ オンデマンド）の取得層。
// 認証不要の公開 JSON API を使う（非公開のため仕様は変わりうる）。
//   ・番組一覧: corners/new_arrivals（新着順。番組×回の単位で返るので番組ごとに 1 件にまとめる）
//   ・回一覧:   series?site_id=&corner_site_id=（program_title / onair_date / closed_at / stream_url=m3u8）
// stream_url は vod-stream.nhk.jp の音声 HLS で、ffmpeg -c copy で無劣化保存できる（radiko/NHKライブとは別系統の手動DL）。

const NEW_ARRIVALS_API = 'https://www.nhk.or.jp/radio-api/app/v1/web/ondemand/corners/new_arrivals'
const SERIES_API = 'https://www.nhk.or.jp/radio-api/app/v1/web/ondemand/series'
const REFERER = 'https://www.nhk.or.jp/radio/ondemand/'

export interface OndemandRef {
  siteId: string
  cornerSiteId: string
}

/** 一覧に出す番組（シリーズ）。最新の放送日時の順に並べる。 */
export interface OndemandProgram {
  /** 番組（シリーズ）ID。回一覧の site_id に使う。 */
  seriesSiteId: string
  /** コーナーID。回一覧の corner_site_id に使う。 */
  cornerSiteId: string
  title: string
  /** R1 / R2 / FM（複数はカンマ区切り） */
  radioBroadcast: string
  /** 最新回の放送日（表示用） */
  onairDate: string
  /** 最新回の放送開始（ISO 8601。並べ替え用） */
  startedAt: string
  thumbnailUrl: string
}

export interface OndemandEpisode {
  /** 回ID（重複DL判定キー） */
  id: string
  /** 回タイトル（program_title） */
  title: string
  /** 副題（program_sub_title） */
  subTitle: string
  /** 放送日（表示用。例「7月11日(土)午後2:00放送」） */
  onairDate: string
  /** 配信終了（表示用。例「2026年7月18日(土)午後4:00配信終了」） */
  closedAt: string
  /** 音声 HLS の m3u8 URL */
  streamUrl: string
  /** 放送開始 YYYYMMDDHHMMSS（分からなければ空） */
  broadcastAt: string
}

export interface OndemandSeries {
  /** 番組名（series title） */
  title: string
  /** 番組説明 */
  description: string
  /** 放送局名 */
  stationName: string
  episodes: OndemandEpisode[]
}

function str(value: unknown): string {
  return value == null ? '' : String(value)
}

/** new_arrivals の JSON を番組一覧に変換する純関数。番組×局 ID で重複を除き、最新順に並べる。 */
export function parseNewArrivals(json: unknown): OndemandProgram[] {
  const obj = (json ?? {}) as Record<string, unknown>
  const raw = Array.isArray(obj.corners) ? (obj.corners as Record<string, unknown>[]) : []
  const byKey = new Map<string, OndemandProgram>()
  for (const c of raw) {
    const seriesSiteId = str(c.series_site_id)
    const cornerSiteId = str(c.corner_site_id)
    if (!seriesSiteId || !cornerSiteId) continue
    const key = `${seriesSiteId}_${cornerSiteId}`
    const item: OndemandProgram = {
      seriesSiteId,
      cornerSiteId,
      title: str(c.title).trim(),
      radioBroadcast: str(c.radio_broadcast),
      onairDate: str(c.onair_date),
      startedAt: str(c.started_at),
      thumbnailUrl: str(c.thumbnail_url),
    }
    const prev = byKey.get(key)
    if (!prev || Date.parse(item.startedAt) > Date.parse(prev.startedAt)) byKey.set(key, item)
  }
  return [...byKey.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
}

const STATION_NAMES: Record<string, string> = { R1: 'NHK AM', R2: 'NHKラジオ第2', FM: 'NHK FM' }

/** radio_broadcast（"R1" / "FM" / "R1,FM"）を放送局名にする。知らないコードはそのまま出す。 */
export function channelNames(codes: string): string {
  return codes
    .split(',')
    .map((code) => STATION_NAMES[code.trim()] ?? code.trim())
    .filter(Boolean)
    .join('・')
}

/** aa_contents_id に含まれる放送開始（例 2026-12-27T23:05:00+09:00）を stamp にする。 */
function broadcastStamp(contentsId: string): string {
  const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+09:00/.exec(contentsId)
  return m ? m.slice(1).join('') : ''
}

/** series API の JSON を OndemandSeries に変換する純関数（stream_url が無い回は落とす）。 */
export function parseOndemandSeries(json: unknown): OndemandSeries {
  const obj = (json ?? {}) as Record<string, unknown>
  const raw = Array.isArray(obj.episodes) ? (obj.episodes as Record<string, unknown>[]) : []
  const episodes: OndemandEpisode[] = raw
    .map((e) => ({
      id: str(e.id),
      title: str(e.program_title),
      subTitle: str(e.program_sub_title),
      onairDate: str(e.onair_date),
      closedAt: str(e.closed_at),
      streamUrl: str(e.stream_url),
      broadcastAt: broadcastStamp(str(e.aa_contents_id)),
    }))
    .filter((e) => e.streamUrl.length > 0)
  return {
    title: str(obj.title),
    description: str(obj.series_description),
    stationName: channelNames(str(obj.radio_broadcast)),
    episodes,
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Referer: REFERER },
  })
  if (!res.ok) throw new Error(`らじる聴き逃しの取得に失敗: ${res.status} ${res.statusText}`)
  return res.json()
}

/** 聴き逃し番組の一覧（新着順）を取得する。 */
export async function fetchOndemandPrograms(): Promise<OndemandProgram[]> {
  return parseNewArrivals(await fetchJson(NEW_ARRIVALS_API))
}

/** site_id / corner_site_id で番組（シリーズ）の回一覧を取得する。 */
export async function fetchOndemandSeries(ref: OndemandRef): Promise<OndemandSeries> {
  const url = `${SERIES_API}?site_id=${encodeURIComponent(ref.siteId)}&corner_site_id=${encodeURIComponent(ref.cornerSiteId)}`
  return parseOndemandSeries(await fetchJson(url))
}
