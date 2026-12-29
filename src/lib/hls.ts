// HLS master playlist から「最高画質/音質の再生変種」を選ぶ純ロジック。
// 貼り付けた master.m3u8 を ffmpeg で劣化なし(-c copy)保存するとき、変種選択と 動画/音声 判定に使う。

export interface HlsSelection {
  /** ffmpeg の -map 0:p:<index> に渡す program 番号（master 内の EXT-X-STREAM-INF 出現順）。master でなければ null。 */
  programIndex: number | null
  /** 選んだ変種が映像を含むか（RESOLUTION 属性の有無で判定） */
  isVideo: boolean
}

/**
 * master playlist から最大 BANDWIDTH の変種を選ぶ。
 * - `#EXT-X-STREAM-INF:` のみを変種として数える（`#EXT-X-I-FRAME-STREAM-INF:` はトリックプレイ用なので除外）。
 * - 選んだ変種に `RESOLUTION=WxH` があれば動画、無ければ音声のみ。
 * - master でない（変種行が無い）場合は programIndex=null、映像有無はテキスト全体の RESOLUTION 有無で推定。
 */
export function pickBestHlsVariant(manifest: string): HlsSelection {
  const variants: { index: number; bandwidth: number; hasResolution: boolean }[] = []
  let index = 0
  for (const line of manifest.split(/\r?\n/)) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const bandwidth = Number(/BANDWIDTH=(\d+)/.exec(line)?.[1] ?? '0')
      const hasResolution = /RESOLUTION=\d+x\d+/.test(line)
      variants.push({ index, bandwidth, hasResolution })
      index++
    }
  }
  if (variants.length === 0) {
    return { programIndex: null, isVideo: /RESOLUTION=\d+x\d+/.test(manifest) }
  }
  const best = variants.reduce((a, b) => (b.bandwidth > a.bandwidth ? b : a))
  return { programIndex: best.index, isVideo: best.hasResolution }
}

export interface HlsVariantChoice {
  /** 最良変種のメディアプレイリスト絶対URL */
  url: string
  isVideo: boolean
}

/**
 * master playlist から最大 BANDWIDTH の変種の「メディアプレイリスト絶対URL」を返す（相対URIは baseUrl で解決）。
 * ffmpeg を介さず自前でセグメントを取得する経路（AES-128 復号 DL）で使う。変種行が無ければ null。
 */
export function pickBestVariantUrl(masterText: string, baseUrl: string): HlsVariantChoice | null {
  const lines = masterText.split(/\r?\n/)
  let best: { bandwidth: number; uri: string; isVideo: boolean } | null = null
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue
    const bandwidth = Number(/BANDWIDTH=(\d+)/.exec(lines[i])?.[1] ?? '0')
    const isVideo = /RESOLUTION=\d+x\d+/.test(lines[i])
    let j = i + 1
    while (j < lines.length && (lines[j].trim() === '' || lines[j].startsWith('#'))) j++
    const uri = lines[j]?.trim()
    if (uri && (best === null || bandwidth > best.bandwidth)) best = { bandwidth, uri, isVideo }
  }
  if (!best) return null
  return { url: new URL(best.uri, baseUrl).toString(), isVideo: best.isVideo }
}

/**
 * 貼り付けたストリーミング URL を、この機能が扱える HLS master(.m3u8) に正規化する。
 * Wowza 等の配信は同一ベース配下に HLS(`playlist.m3u8`) と DASH(`manifest.mpd`) を併存させるため、
 * DASH の `…/manifest.mpd` を同ベースの `…/playlist.m3u8` に読み替える（クエリ/署名トークンは保持）。
 * 既に m3u8 等ならそのまま返す（未知の .mpd は HLS 版の在処が不明なので触らない）。
 */
export function normalizeToHlsMaster(rawUrl: string): string {
  const url = rawUrl.trim()
  return url.replace(/\/manifest\.mpd(\?.*)?$/i, '/playlist.m3u8$1')
}

/** メディアプレイリストの #EXTINF 合計（秒）を返す。総尺が不明なら 0。進捗%の分母に使う。 */
export function sumExtinf(mediaPlaylist: string): number {
  let total = 0
  const re = /#EXTINF:\s*([\d.]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(mediaPlaylist))) {
    const v = Number(m[1])
    if (!Number.isNaN(v)) total += v
  }
  return Math.round(total)
}

/** ファイル名に使えない文字を潰し、動画は .mp4 / 音声は .m4a を付ける。 */
export function hlsOutputName(name: string, isVideo: boolean): string {
  const base =
    name
      .replace(/[<>:"/\\|?*\s]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[_.]+|[_.]+$/g, '')
      .slice(0, 100) || 'hls'
  return `${base}${isVideo ? '.mp4' : '.m4a'}`
}
