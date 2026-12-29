// ポッドキャストの「番組ページ URL」を、実際の配信フィード URL へ解決する層。
//
// 一部の放送局は、購読用の RSS を表に出さず番組ページ（WordPress 等）だけを見せる。
// ニッポン放送 podcast.1242.com/<slug>/ はページ内 JS 変数 myAjaxObject の "rssfeed" に
// Omny Studio（omnycontent.com）の podcast.rss を持つため、そこから公開 RSS を取り出す。
// TOKYO FM tfm.co.jp/podcast/<slug> はページに Megaphone の公開 RSS を埋め込む。
// Apple Podcasts podcasts.apple.com/.../id<数字> は視聴ページのみで RSS を出さないため、
// iTunes Lookup API（itunes.apple.com/lookup?id=<数字>）が返す feedUrl（裏の公開 RSS）へ解決する。
//
// フィード取得（epg/podcast.ts）と DL（downloader.ts）を分離する設計に合わせ、
// ここは「入力 URL → フィード URL」の正規化だけを担う（純粋な抽出関数＋薄い fetch）。

/** ニッポン放送 podcast のホスト。ルート以外の番組ページのみ解決対象にする。 */
const NIPPON_PODCAST_HOST = 'podcast.1242.com'

/** TOKYO FM podcast のホスト（www 有無どちらも）。/podcast/<slug> の番組ページを解決対象にする。 */
const TFM_HOSTS = new Set(['www.tfm.co.jp', 'tfm.co.jp'])

/** Apple Podcasts のホスト。/.../id<数字> の視聴ページを解決対象にする。 */
const APPLE_PODCASTS_HOST = 'podcasts.apple.com'

/** URL が ニッポン放送の番組ページ（podcast.1242.com/<slug>/）かどうか。ルート直下は対象外。 */
export function isNipponPodcastPage(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim())
    return u.hostname === NIPPON_PODCAST_HOST && u.pathname.replace(/\/+$/, '') !== ''
  } catch {
    return false
  }
}

/** URL が TOKYO FM の番組ページ（tfm.co.jp/podcast/<slug>）かどうか。 */
export function isTfmPodcastPage(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim())
    return TFM_HOSTS.has(u.hostname) && /^\/podcast\/[^/]+/.test(u.pathname)
  } catch {
    return false
  }
}

/** ページ HTML から Megaphone の公開 RSS(feeds.megaphone.fm/<slug>) の絶対 URL を取り出す（純関数）。 */
export function extractMegaphoneFeedUrl(html: string): string | null {
  const m = html.match(/feeds\.megaphone\.fm\/[A-Za-z0-9_-]+/i)
  return m ? `https://${m[0]}` : null
}

/** Apple Podcasts URL からポッドキャスト id（パス中の id<数字>）を取り出す。無ければ null。 */
export function applePodcastId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim())
    if (u.hostname !== APPLE_PODCASTS_HOST) return null
    const m = u.pathname.match(/\/id(\d+)/)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/**
 * iTunes Lookup API の JSON テキストから配信フィード(feedUrl) を取り出す（純関数）。
 * results[0].feedUrl が裏の公開 RSS。空・欠落・JSON でないなら null。
 */
export function extractAppleFeedUrl(jsonText: string): string | null {
  try {
    const data = JSON.parse(jsonText) as { results?: Array<{ feedUrl?: unknown }> }
    const feed = data.results?.[0]?.feedUrl
    return typeof feed === 'string' && feed.trim() ? feed.trim() : null
  } catch {
    return null
  }
}

/**
 * ニッポン放送番組ページの HTML から Omny の RSS URL を取り出す（純関数・テスト可）。
 * ページには myAjaxObject = {... "rssfeed":"https:\/\/www.omnycontent.com\/...\/podcast.rss" ...} がある。
 * 見つからない／omnycontent の .rss でない場合は null。
 */
export function extractNipponRssUrl(html: string): string | null {
  const m = html.match(/"rssfeed"\s*:\s*"([^"]+)"/)
  if (!m) return null
  const raw = m[1].replace(/\\\//g, '/').trim() // JSON 内の \/ を / に戻す
  try {
    const u = new URL(raw)
    if (u.hostname.endsWith('omnycontent.com') && /\.rss$/i.test(u.pathname)) return u.toString()
  } catch {
    // 抽出値が URL でない → 解決失敗として扱う
  }
  return null
}

async function fetchPageText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      // 番組ページは通常のブラウザ想定。既定 UA だと弾く配信もあるため明示する。
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) hinaroku/0.1 (personal use)',
    },
  })
  if (!res.ok) throw new Error(`番組ページの取得に失敗: ${res.status} ${res.statusText} (${url})`)
  return res.text()
}

/**
 * 入力 URL を配信フィード URL に解決する。
 * ニッポン放送・TOKYO FM の番組ページ、Apple Podcasts の視聴ページは裏の公開 RSS を取り出して返す。
 * それ以外はそのまま（trim のみ）返す。fetchText はテストで差し替え可能。
 */
export async function resolveFeedUrl(
  rawUrl: string,
  fetchText: (url: string) => Promise<string> = fetchPageText,
): Promise<string> {
  const url = rawUrl.trim()
  if (isNipponPodcastPage(url)) {
    const rss = extractNipponRssUrl(await fetchText(url))
    if (!rss) throw new Error(`ニッポン放送の番組ページから公開 RSS を見つけられませんでした: ${url}`)
    return rss
  }
  if (isTfmPodcastPage(url)) {
    // TOKYO FM は番組ページに Megaphone の公開 RSS を埋め込んでいる
    const rss = extractMegaphoneFeedUrl(await fetchText(url))
    if (!rss) throw new Error(`TOKYO FM の番組ページから公開 RSS を見つけられませんでした: ${url}`)
    return rss
  }
  const appleId = applePodcastId(url)
  if (appleId) {
    // Apple Podcasts は視聴ページのみで RSS を出さないため、iTunes Lookup API で裏の feedUrl を得る。
    const feed = extractAppleFeedUrl(await fetchText(`https://itunes.apple.com/lookup?id=${appleId}`))
    if (!feed) throw new Error(`Apple Podcasts から配信フィード(RSS)を見つけられませんでした: ${url}`)
    return feed
  }
  return url
}
