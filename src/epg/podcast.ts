import { XMLParser } from 'fast-xml-parser'
import type { PodcastFeed, Program } from '../lib/types'
import { decodeCharRefs, htmlToText } from '../lib/text'

// ポッドキャストの RSS 2.0 / Atom フィードを取得し、共通の Program[] に落とす。
// radiko/NHK と違い認証・ライブキャプチャは不要で、enclosure(音声直リンク)を後段(downloader)が直接 DL する。
// EPG 取得(ここ)と DL(downloader.ts)を分離し、フィード側/ネットワーク側どちらの問題か切り分けられる構造を保つ。

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: true,
  trimValues: true,
})

type Node = Record<string, unknown>

function asRecord(value: unknown): Node {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as Node) : {}
}

function asArray(value: unknown): unknown[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

/** タグ値(文字列 / 数値 / {'#text',...} / 配列)から表示テキストを取り出す。 */
function pickText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.length > 0 ? pickText(value[0]) : ''
  const rec = value as Node
  return rec['#text'] != null ? String(rec['#text']) : ''
}

function attr(value: unknown, name: string): string {
  const v = asRecord(value)[name]
  return v == null ? '' : decodeCharRefs(String(v))
}

/** 画面に出す文字列。パーサが戻さない文字参照を戻す（guid など識別に使う値は、変えないために使わない）。 */
function displayText(value: unknown): string {
  return decodeCharRefs(pickText(value))
}

/**
 * フィードの安定した識別子を決める。feed.id 明示があれば優先。無ければ URL の host+path をスラグ化する
 * （予約の station_id・GUID 欠落時の重複判定フォールバックに使うため、フィード内で一定であればよい）。
 */
export function resolveFeedId(feed: PodcastFeed): string {
  if (feed.id && feed.id.trim()) return feed.id.trim()
  try {
    const u = new URL(feed.url)
    const slug = `${u.hostname}${u.pathname}`
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 64)
    return slug || 'feed'
  } catch {
    const slug = feed.url
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 64)
    return slug || 'feed'
  }
}

/** Date を実行機ローカル（JST 想定）の `YYYYMMDDHHMMSS` に整形する（radiko/NHK の ft と同じ壁時計表現）。 */
export function dateToStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * pubDate / published を `YYYYMMDDHHMMSS`（実行機ローカル＝JST の壁時計）に変換する。
 * RFC-822（RSS）も ISO8601（Atom）も Date が解釈できる。想定外・解釈不能なら空文字。
 */
export function pubDateToStamp(input: string): string {
  const t = Date.parse(input)
  return Number.isNaN(t) ? '' : dateToStamp(new Date(t))
}

/** itunes:duration（"3600" 秒 / "H:MM:SS" / "MM:SS"）を秒数にする。解釈不能なら 0。 */
export function parseItunesDuration(input: string): number {
  const s = input.trim()
  if (!s) return 0
  if (/^\d+$/.test(s)) return Number(s)
  const parts = s.split(':').map((x) => Number(x))
  if (parts.some((n) => Number.isNaN(n))) return 0
  return parts.reduce((acc, n) => acc * 60 + n, 0)
}

/** RSS の enclosure（複数あれば最初の audio、無ければ最初）または media:content から音声 URL を取る。 */
function rssEnclosureUrl(item: Node): string {
  const enclosures = asArray(item.enclosure)
  const audio = enclosures.find((e) => attr(e, '@_type').startsWith('audio')) ?? enclosures[0]
  const encUrl = attr(audio, '@_url')
  if (encUrl) return encUrl
  return attr(asArray(item['media:content'])[0], '@_url')
}

function rssItemToProgram(item: Node, feedId: string, stationName: string): Program {
  const guid = pickText(item.guid)
  const url = rssEnclosureUrl(item)
  return {
    source: 'podcast',
    stationId: feedId,
    stationName,
    areaId: '',
    programId: guid,
    ft: pubDateToStamp(pickText(item.pubDate)),
    to: '',
    durationSec: parseItunesDuration(pickText(item['itunes:duration'])),
    title: displayText(item.title),
    performersText: displayText(item['itunes:author']) || displayText(item['dc:creator']),
    description: htmlToText(pickText(item.description)),
    info: htmlToText(pickText(item['content:encoded'])),
    performers: [],
    url: url || undefined,
  }
}

/** Atom の link[rel=enclosure] から音声 URL を取る。 */
function atomEnclosureUrl(entry: Node): string {
  const links = asArray(entry.link)
  const enclosure = links.find((l) => attr(l, '@_rel') === 'enclosure')
  return attr(enclosure, '@_href')
}

function atomEntryToProgram(entry: Node, feedId: string, stationName: string): Program {
  const url = atomEnclosureUrl(entry)
  const published = pickText(entry.published) || pickText(entry.updated)
  return {
    source: 'podcast',
    stationId: feedId,
    stationName,
    areaId: '',
    programId: pickText(entry.id),
    ft: pubDateToStamp(published),
    to: '',
    durationSec: parseItunesDuration(pickText(entry['itunes:duration'])),
    title: displayText(entry.title),
    performersText: displayText(asRecord(entry.author).name),
    description: htmlToText(pickText(entry.summary)),
    info: htmlToText(pickText(entry.content)),
    performers: [],
    url: url || undefined,
  }
}

/**
 * RSS 2.0 / Atom フィードの XML を Program[] に変換する（純関数。テスト・オフライン利用可）。
 * RSS: rss>channel>item[]、Atom: feed>entry[] を検出する。どちらでもなければ空配列。
 */
export function parsePodcastFeed(xmlText: string, feed: PodcastFeed): Program[] {
  const feedId = resolveFeedId(feed)
  const root = parser.parse(xmlText) as Node

  const rss = asRecord(root.rss)
  if (rss.channel != null) {
    const channel = asRecord(asArray(rss.channel)[0])
    const stationName = feed.name || displayText(channel.title) || feedId
    return asArray(channel.item).map((item) => rssItemToProgram(asRecord(item), feedId, stationName))
  }

  const atom = asRecord(root.feed)
  if (atom.entry != null || atom.title != null) {
    const stationName = feed.name || displayText(atom.title) || feedId
    return asArray(atom.entry).map((entry) => atomEntryToProgram(asRecord(entry), feedId, stationName))
  }

  return []
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': 'hinaroku/0.1 (personal use)' } })
  if (!res.ok) throw new Error(`ポッドキャストフィードの取得に失敗: ${res.status} ${res.statusText} (${url})`)
  return res.text()
}

/** 指定フィードを取得して Program[] を返す。 */
export async function fetchPodcastEpisodes(feed: PodcastFeed): Promise<Program[]> {
  return parsePodcastFeed(await fetchText(feed.url), feed)
}
