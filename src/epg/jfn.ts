import { pubDateToStamp } from './podcast'
import { htmlToText } from '../lib/text'
import type { PodcastFeed, Program } from '../lib/types'

// JFN Pods（jfn-pods.com）の番組ページ URL を購読対応するアダプタ。
//
// JFN は配信基盤が 2 系統あり（Megaphone: traffic.megaphone.fm / AuDee: cf.audee.jp）、各エピソードの
// voice ページ JSON-LD(PodcastEpisode) の associatedMedia.contentUrl にどちらの直 mp3 も入る。
// このアダプタは配信基盤に依らず **JFN の /voice 一覧を全ページ列挙し、voice ページごとに JSON-LD から
// Program を組む**（Megaphone/AuDee 混在番組でも全話を確実に取得できる）。
//
// 不変条件: Megaphone の公開 RSS(feeds.megaphone.fm/<slug>) には丸投げしないこと。効率は上がるが、RSS には
// その番組の Megaphone 配信分しか載らず、同一番組に混在する AuDee 配信回・地上波の古い回が欠落する
// voice 一覧を正とする。
// radiko/NHK 同様、EPG 取得とダウンロード（downloader が enclosure を直 DL）を分離した構造に載る。

const JFN_HOST = 'jfn-pods.com'
const JFN_ORIGIN = 'https://jfn-pods.com'
/** voice ページの同時取得の上限。回の数だけページを開くので、配信元に負担をかけないよう小さくする。 */
const FETCH_CONCURRENCY = 3
/** 取得済みの回。一覧の表示と録音で同じ voice ページを何度も開かないよう、起動中は覚えておく。 */
const voiceCache = new Map<string, JfnVoiceEpisode>()

/** URL が JFN Pods の番組（/program/<数字>…）か。voice ページ・一覧も許容する。 */
export function isJfnProgramUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim())
    return u.hostname === JFN_HOST && /^\/program\/\d+/.test(u.pathname)
  } catch {
    return false
  }
}

/** JFN 番組 URL から番組 ID（数字）を取り出す。取れなければ null。 */
export function jfnProgramId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim())
    return u.pathname.match(/^\/program\/(\d+)/)?.[1] ?? null
  } catch {
    return null
  }
}

/** /voice 一覧 HTML から voice コード（/program/<id>/voice/<code>）を出現順・重複排除で取り出す。 */
export function extractVoiceCodes(html: string, programId: string): string[] {
  const re = new RegExp(`/program/${programId}/voice/([A-Za-z0-9]{4,})`, 'g')
  const seen = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) seen.add(m[1])
  return [...seen]
}

/** /voice 一覧 HTML のページャ（?page=N）から最終ページ番号を得る。無ければ 1。 */
export function lastVoicePage(html: string): number {
  let max = 1
  const re = /\/voice\?page=(\d+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) max = Math.max(max, Number(m[1]))
  return max
}

export interface JfnVoiceEpisode {
  title: string
  /** 直 mp3 URL（Megaphone/AuDee いずれも contentUrl） */
  contentUrl: string
  datePublished: string
  description: string
  seriesName: string
}

/**
 * voice ページ HTML の JSON-LD から音源 mp3 とメタを取り出す。無ければ null。
 * 音源・題名は PodcastEpisode ノード、配信日は Article ノードにある（PodcastEpisode には日付が無い）ため、
 * 全ノードを走査して PodcastEpisode.datePublished を優先し、無ければ他ノードの datePublished を補完する。
 */
export function extractVoiceEpisode(html: string): JfnVoiceEpisode | null {
  const nodes: Record<string, unknown>[] = []
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    try {
      const json = JSON.parse(m[1]) as unknown
      for (const n of Array.isArray(json) ? json : [json]) nodes.push(n as Record<string, unknown>)
    } catch {
      // 壊れた JSON-LD ブロックは無視して次へ
    }
  }

  const episode = nodes.find((o) => {
    if (o?.['@type'] !== 'PodcastEpisode') return false
    const media = (o.associatedMedia ?? {}) as Record<string, unknown>
    return typeof media.contentUrl === 'string' && media.contentUrl !== ''
  })
  if (!episode) return null

  const media = episode.associatedMedia as Record<string, unknown>
  const series = (episode.partOfSeries ?? {}) as Record<string, unknown>
  const dateNode = nodes.find((o) => typeof o?.datePublished === 'string' && o.datePublished !== '')
  return {
    title: String(episode.name ?? ''),
    contentUrl: String(media.contentUrl),
    datePublished: String(episode.datePublished ?? dateNode?.datePublished ?? ''),
    description: String(episode.description ?? ''),
    seriesName: String(series.name ?? ''),
  }
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) hinaroku/0.1 (personal use)' },
  })
  if (!res.ok) throw new Error(`JFN ページの取得に失敗: ${res.status} ${res.statusText} (${url})`)
  return res.text()
}

/** items を同時実行数 limit で写像する（順序保持、失敗は呼び出し側で握る）。 */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

function voiceEpisodeToProgram(code: string, ep: JfnVoiceEpisode, programId: string, fallbackName: string): Program {
  return {
    source: 'podcast',
    stationId: `jfn-${programId}`,
    stationName: fallbackName || ep.seriesName || `jfn-${programId}`,
    areaId: '',
    // voice ページ URL を安定 GUID にする（重複判定・録音済み管理のキー）。
    programId: `${JFN_ORIGIN}/program/${programId}/voice/${code}`,
    ft: pubDateToStamp(ep.datePublished),
    to: '',
    durationSec: 0,
    title: ep.title,
    performersText: '',
    description: htmlToText(ep.description),
    info: '',
    performers: [],
    url: ep.contentUrl,
  }
}

/**
 * JFN Pods の番組 URL からエピソード一覧（Program[]）を取得する。
 * /voice 一覧を全ページ列挙し、voice ページごとに JSON-LD から Program を組む（配信基盤に依らず全話）。
 * ネットワーク I/O を伴う。fetchPage はテストで差し替える。
 */
export async function fetchJfnEpisodes(
  feed: PodcastFeed,
  fetchPage: (url: string) => Promise<string> = fetchText,
): Promise<Program[]> {
  const programId = jfnProgramId(feed.url)
  if (!programId) throw new Error(`JFN の番組 URL が不正です: ${feed.url}`)

  // /voice をページング列挙して全 voice コードを集める。
  const listHtml = await fetchPage(`${JFN_ORIGIN}/program/${programId}/voice`)
  const codes = extractVoiceCodes(listHtml, programId)
  if (codes.length === 0) throw new Error(`JFN 番組にエピソードが見つかりません: ${feed.url}`)
  const lastPage = lastVoicePage(listHtml)
  for (let page = 2; page <= lastPage; page++) {
    const html = await fetchPage(`${JFN_ORIGIN}/program/${programId}/voice?page=${page}`)
    for (const c of extractVoiceCodes(html, programId)) if (!codes.includes(c)) codes.push(c)
  }

  // 各 voice ページの JSON-LD から音源(Megaphone/AuDee どちらの直 mp3 も contentUrl)とメタを取り出す。
  const built = await mapLimit(codes, FETCH_CONCURRENCY, async (code) => {
    try {
      const url = `${JFN_ORIGIN}/program/${programId}/voice/${code}`
      const ep = voiceCache.get(url) ?? extractVoiceEpisode(await fetchPage(url))
      if (ep) voiceCache.set(url, ep)
      return ep ? voiceEpisodeToProgram(code, ep, programId, feed.name || ep.seriesName || '') : null
    } catch {
      return null
    }
  })
  return built.filter((p): p is Program => p !== null)
}
