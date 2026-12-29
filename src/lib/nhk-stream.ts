import { XMLParser } from 'fast-xml-parser'

// NHKらじる★らじるのライブHLS(m3u8) URL を config_web.xml から解決する。
// ストリームのホスト・数値IDは NHK 側で可変のため URL をハードコードせず、実行時に都度取得する
// （2026年に3波→2波再編が予定されており r2 が消える可能性もあるため、欠損は許容する）。認証は不要。
const CONFIG_URL = 'https://www.nhk.or.jp/radio/config/config_web.xml'

// 値は文字列のまま扱う（areakey の先頭ゼロ保持・URL を数値化させない）。CDATA は既定でテキスト値になる。
const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, processEntities: true, trimValues: true })

type XmlNode = Record<string, unknown>

function asRecord(value: unknown): XmlNode {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as XmlNode) : {}
}

function asArray(value: unknown): XmlNode[] {
  if (value == null) return []
  return (Array.isArray(value) ? value : [value]) as XmlNode[]
}

function str(node: XmlNode, key: string): string {
  const value = node[key]
  return value == null ? '' : String(value)
}

/** サービス(r1/r2/r3) を config_web.xml のタグ名に対応させる。r3(=NHK-FM) は `fmhls`（配信XMLに r3hls は無い）。 */
function hlsTag(service: string): 'r1hls' | 'r2hls' | 'fmhls' {
  if (service === 'r2') return 'r2hls'
  if (service === 'r3' || service === 'fm') return 'fmhls'
  return 'r1hls'
}

/**
 * config_web.xml を解析し、areaKey(例 '130'=東京) と service のライブHLS URL を返す（純関数）。
 * 該当エリア・タグが無ければ空文字。構造: radiru_config > stream_url > data[] { areakey, r1hls, r2hls, fmhls }。
 */
export function parseHlsUrl(xml: string, areaKey: string, service: string): string {
  const root = parser.parse(xml) as XmlNode
  const streamUrl = asRecord(asRecord(root.radiru_config).stream_url)
  const tag = hlsTag(service)
  for (const data of asArray(streamUrl.data)) {
    if (str(data, 'areakey') === areaKey) return str(data, tag)
  }
  return ''
}

/** config_web.xml を取得して指定エリア・サービスのライブHLS URL を返す。見つからなければ throw。 */
export async function fetchNhkHlsUrl(areaKey: string, service: string): Promise<string> {
  const res = await fetch(CONFIG_URL, { headers: { 'User-Agent': 'hinaroku/0.1 (personal use)' } })
  if (!res.ok) throw new Error(`NHK配信設定(config_web.xml)の取得に失敗: ${res.status} ${res.statusText}`)
  const url = parseHlsUrl(await res.text(), areaKey, service)
  if (!url) throw new Error(`NHKのライブHLS URLが見つかりません (areakey=${areaKey}, service=${service})`)
  return url
}
