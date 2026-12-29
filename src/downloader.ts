import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

// ポッドキャストのエピソード音声(enclosure URL)を output_dir へ直接ダウンロードする。
// radiko と異なり認証・ライブキャプチャ・外部ツールは不要（HTTP GET のみ）。

/** ファイル名に使えない文字（Windows 禁止文字と空白）を `_` に潰し、前後のドット/空白/アンダースコアを除く。 */
export function sanitizeFileName(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '')
}

/**
 * 保存名用サニタイズ。Windows 禁止文字（`< > : " / \ | ? *`）と制御文字だけを空白に置換し、
 * 空白（全角含む）を 1 個に畳む。日本語・「」【】・スペース区切りは保持する（保存名フォーマット用）。
 */
export function sanitizeForFilename(name: string): string {
  return name
    .replaceAll('/', '／')
    .replaceAll(':', '：')
    .replaceAll('*', '＊')
    .replaceAll('?', '？')
    .replaceAll('"', '＂')
    .replaceAll('<', '＜')
    .replaceAll('>', '＞')
    .replaceAll('|', '｜')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/[\s　]+/g, ' ')
    .replace(/[.\s]+$/g, '')
    .trim()
}

/** 保存フォルダ名の最大長。フォルダとファイル名の両方に番組名が入るので短めに切る（MAX_PATH 対策）。 */
const MAX_FOLDER_LENGTH = 80

/** 番組名・キーワードからサブフォルダ名を作る。空になる場合は fallback。 */
export function folderNameFor(name: string, fallback: string): string {
  // % は出力テンプレートとして解釈するツールがあるので全角にする。切った後の末尾の空白・ドットは取り直す。
  const full = sanitizeForFilename(name).replaceAll('%', '％')
  return sanitizeForFilename(full.slice(0, MAX_FOLDER_LENGTH)) || fallback
}

/** 保存名 base（拡張子を除く）の最大長。Windows の MAX_PATH 余裕を見た安全値。 */
const MAX_BASE_LENGTH = 200

/** 保存パスの上限。Windows の MAX_PATH(260) から余裕を引いた値。 */
const MAX_PATH_LENGTH = 250
/** 長さの計算に含める、拡張子の分。 */
const EXTENSION_ROOM = 8

/** 保存先フォルダと合わせて長くなりすぎるときは、ファイル名を縮める。 */
export function clipToPath(outputDir: string, base: string): string {
  const room = Math.max(20, MAX_PATH_LENGTH - resolve(outputDir).length - EXTENSION_ROOM)
  return base.length <= room
    ? base
    : base
        .slice(0, room)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trim()
}

/** 保存に使う拡張子。配信元の URL の指定をそのまま使うと、実行できるファイルとして保存され得る。 */
const MEDIA_EXTENSIONS = new Set(['.mp3', '.m4a', '.m4b', '.aac', '.mp4', '.ogg', '.opus', '.wav', '.flac'])

/** 開くと実行される形式。配信元の URL がこれで終わるものは取得しない。 */
const EXECUTABLE_EXTENSION =
  /\.(exe|com|scr|pif|bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|msix|appx|dll|cpl|jar|reg|lnk|url|scf|inf|apk|sh|app|dmg|pkg|iso|img)$/i

/** 実行できるファイルを指す URL なら例外を投げる。末尾のドット・空白は Windows が無視するので除いて調べる。 */
function refuseExecutable(url: string): void {
  let path: string
  try {
    path = decodeURIComponent(new URL(url).pathname)
  } catch {
    return
  }
  if (EXECUTABLE_EXTENSION.test(path.replace(/[.\s/]+$/, '')))
    throw new Error('実行できるファイルを指す URL のため、録音しませんでした。')
}

/** URL のパス末尾から音声・動画の拡張子を取り出す。それ以外は空文字。 */
function extFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname
    const m = /\.([a-zA-Z0-9]{1,5})$/.exec(path)
    const ext = m ? `.${m[1].toLowerCase()}` : ''
    return MEDIA_EXTENSIONS.has(ext) ? ext : ''
  } catch {
    return ''
  }
}

export interface DownloadParams {
  /** enclosure(音声直リンク)URL */
  url: string
  /** 保存先ディレクトリ（config.output_dir） */
  outputDir: string
  /** フィード識別子（programTitle が無いときの代替） */
  feedId: string
  /** 番組（フィード）タイトル。保存名の主要部。無ければ feedId で代替。 */
  programTitle?: string
  /** 公開日時 YYYYMMDDHHMMSS（無ければ配信日を保存名に出さない） */
  ft: string
  /** エピソードタイトル（生。放送回数＋「サブタイトル」を含むことが多い） */
  title: string
  /** 進捗通知（onProgress(受信バイト, 総バイト)）。総バイト不明時は total=0。 */
  onProgress?: (done: number, total: number) => void
  /** abort で取得を中断する（クライアント切断時に残さない）。 */
  signal?: AbortSignal
}

export interface NameParts {
  /** 番組（フィード）タイトル。無ければ feedId で代替。 */
  programTitle?: string
  feedId?: string
  /** 公開日時 YYYYMMDDHHMMSS（無ければ配信日を出さない） */
  ft: string
  /** エピソードタイトル（生） */
  title: string
}

/**
 * 拡張子を除いた保存名 base を作る（番組横断で統一）:
 *   `{番組タイトル} {エピソードタイトル} [{配信日YYYYMMDD}]`
 * エピソードタイトル・配信日は
 * 取得できなければ出さない。番組タイトルが無ければ feedId で代替。全て空なら 'episode'。
 */
export function podcastBaseName(p: NameParts): string {
  const program = sanitizeForFilename(p.programTitle || p.feedId || '')
  const episode = sanitizeForFilename(p.title)
  const date = /^\d{8}/.test(p.ft) ? p.ft.slice(0, 8) : ''

  const parts: string[] = []
  if (program) parts.push(program)
  if (episode) parts.push(episode)

  let base = parts.join(' ').slice(0, MAX_BASE_LENGTH).trim()
  if (date) base = `${base} [${date}]`.trim()
  return base || 'episode'
}

/** ポッドキャスト保存ファイル名。base（統一フォーマット）＋ URL 末尾の音声・動画の拡張子（それ以外は .mp3）。 */
export function podcastFileName(p: DownloadParams): string {
  const ext = extFromUrl(p.url) || '.mp3'
  return `${clipToPath(p.outputDir, podcastBaseName(p))}${ext}`
}

export type DownloadEpisode = (p: DownloadParams) => Promise<string>

/**
 * enclosure を取得してファイルに書き出す。保存したフルパスを返す。
 * onProgress があればボディを逐次読みして受信バイト/総バイト(Content-Length)を通知する。
 * 個人利用・番組1本単位のためメモリに全保持してから書き出す（部分ファイルを残さず原子的）。
 * 取得失敗・書込失敗は例外を投げ、呼び出し側(download-run)が failed 扱いにする。
 */
export const downloadPodcastEpisode: DownloadEpisode = async (p) => {
  refuseExecutable(p.url)
  const res = await fetch(p.url, { headers: { 'User-Agent': 'hinaroku/0.1 (personal use)' }, signal: p.signal })
  if (!res.ok) {
    throw new Error(`エピソードのダウンロードに失敗: ${res.status} ${res.statusText}`)
  }
  // 転送先が実行できるファイルの場合も保存しない。
  refuseExecutable(res.url || p.url)
  const outputPath = resolve(p.outputDir, podcastFileName(p))
  await mkdir(dirname(outputPath), { recursive: true })

  const total = Number(res.headers.get('content-length') ?? '0')
  let buffer: Buffer
  if (p.onProgress && res.body) {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let done = 0
    for (;;) {
      const { value, done: finished } = await reader.read()
      if (finished) break
      chunks.push(value)
      done += value.length
      p.onProgress(done, total)
    }
    buffer = Buffer.concat(chunks)
  } else {
    buffer = Buffer.from(await res.arrayBuffer())
  }
  await writeFile(outputPath, buffer)
  return outputPath
}
