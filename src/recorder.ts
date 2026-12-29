import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { hlsOutputName, pickBestHlsVariant, pickBestVariantUrl, sumExtinf } from './lib/hls'

// 録音の外部委譲。NHK は ffmpeg でライブ HLS を直接キャプチャする。
// radiko の録音は lib/radiko.ts（Node 実装）に分離している。
// EPG 取得(src/epg)と録音(ここ)を分離し、radiko 仕様変更時にどちらの問題か切り分けられる構造を保つ。

interface RunResult {
  stdout: string
  stderr: string
}

/**
 * 子プロセスを実行して完了を待つ。認証情報は env で渡し、引数・ログには出さない。
 * onStdout があれば stdout を逐次渡す（ffmpeg の -progress pipe:1 の解析に使う）。
 * signal が abort されたら子プロセスを kill する（クライアント切断・キャンセル時に ffmpeg を残さない）。
 * stdin は閉じる（ffmpeg が stdin 待ちで止まらないように。呼び出し側でも -nostdin を付ける）。
 */
function runProcess(
  cmd: string,
  args: string[],
  env: Record<string, string>,
  onStdout?: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) {
      reject(new Error('中断されました'))
      return
    }
    const child = spawn(cmd, args, {
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const onAbort = (): void => {
      child.kill('SIGKILL')
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (d: Buffer) => {
      const s = d.toString()
      stdout += s
      onStdout?.(s)
    })
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) {
        reject(new Error('中断されました'))
        return
      }
      if (code === 0) resolvePromise({ stdout, stderr })
      else reject(new Error(`${cmd} が異常終了しました (code=${code}): ${stderr.slice(-400).trim()}`))
    })
  })
}

/**
 * ffmpeg の `-progress pipe:1` 出力（key=value 行）から経過秒を拾い、総尺 totalSec に対する進捗を通知する
 * onStdout ハンドラを作る。out_time_us（マイクロ秒）を秒に直して onProgress(秒, 総尺) を呼ぶ。
 */
export function makeFfmpegProgress(
  totalSec: number,
  onProgress: (sec: number, totalSec: number) => void,
): (chunk: string) => void {
  let buf = ''
  return (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      const m = /^out_time_us=(\d+)/.exec(line)
      if (m) onProgress(Math.floor(Number(m[1]) / 1_000_000), totalSec)
    }
  }
}

export interface NhkRecordParams {
  /** ffmpeg 実行ファイルのパス（config.tools.ffmpeg_path。既定 'ffmpeg'） */
  ffmpegPath: string
  /** ライブ HLS の m3u8 URL（nhk-stream.fetchNhkHlsUrl で解決） */
  hlsUrl: string
  /** 録音秒数（放送残り時間） */
  durationSec: number
  /** 出力ファイルのフルパス（.m4a） */
  outputPath: string
}

/** ffmpeg で NHK ライブ HLS を指定秒数キャプチャする（再エンコードなし・瞬断再接続あり）。 */
export async function recordNhk(p: NhkRecordParams): Promise<string> {
  const args = [
    '-y',
    '-nostdin',
    '-reconnect',
    '1',
    '-reconnect_streamed',
    '1',
    '-reconnect_delay_max',
    '30',
    '-i',
    p.hlsUrl,
    '-t',
    String(p.durationSec),
    '-c',
    'copy',
    p.outputPath,
  ]
  await mkdir(dirname(p.outputPath), { recursive: true }) // 種類別サブフォルダを自動作成（ffmpeg は親を作らない）
  await runProcess(p.ffmpegPath, args, {})
  return p.outputPath
}

export interface HlsDownloadParams {
  /** ffmpeg 実行ファイルのパス（config.tools.ffmpeg_path） */
  ffmpegPath: string
  /** 貼り付けた HLS の master.m3u8 URL（署名トークン付きでも可） */
  url: string
  /** 保存先ディレクトリ（config.output_dir） */
  outputDir: string
  /** 保存ファイル名（拡張子なし。動画=.mp4 / 音声=.m4a を自動付与） */
  name: string
  /** 進捗通知（onProgress(経過秒, 総尺秒)）。指定時は ffmpeg -progress で経過を拾う。 */
  onProgress?: (sec: number, totalSec: number) => void
  /** abort でマニフェスト取得と ffmpeg を中断する（クライアント切断時に ffmpeg を残さない）。 */
  signal?: AbortSignal
  /** 取得に付ける追加ヘッダ（Referer 等。CDN が要求する場合のみ）。 */
  headers?: Record<string, string>
}

export interface HlsDownloadResult {
  filePath: string
  isVideo: boolean
}

/** CRLF 区切りの ffmpeg -headers 文字列にする（末尾 CRLF 付き）。空なら undefined。 */
function toFfmpegHeaders(headers?: Record<string, string>): string | undefined {
  if (!headers || Object.keys(headers).length === 0) return undefined
  return (
    Object.entries(headers)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n') + '\r\n'
  )
}

async function fetchManifest(url: string, signal?: AbortSignal, headers?: Record<string, string>): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'hinaroku/0.1 (personal use)', ...headers },
    signal,
  })
  if (!res.ok) throw new Error(`HLS マニフェストの取得に失敗: ${res.status} ${res.statusText}`)
  return res.text()
}

export interface HlsFfmpegArgsParams {
  url: string
  outputPath: string
  headers?: Record<string, string>
  /** -progress pipe:1 で進捗を拾うか */
  withProgress: boolean
  /** 最高画質/音質の program 番号（null なら ffmpeg 既定の選択に任せる） */
  programIndex: number | null
}

/**
 * HLS 保存用の ffmpeg 引数を組む（純関数）。
 *
 * `-sn` は必須: 一部の配信は master に WebVTT の字幕レンディションを含み、program をまとめて -map すると
 * 字幕まで copy 対象になる。WebVTT は ipod(.m4a)/mp4 コンテナに copy できず
 * 「Could not find tag for codec webvtt」で ffmpeg 全体が異常終了する
 * （実測）。-c copy である限り字幕は保存できないため常に落とす。
 */
export function buildHlsFfmpegArgs(p: HlsFfmpegArgsParams): string[] {
  const args = ['-y', '-nostdin']
  const ffHeaders = toFfmpegHeaders(p.headers)
  if (ffHeaders) args.push('-headers', ffHeaders)
  if (p.withProgress) args.push('-progress', 'pipe:1', '-nostats')
  args.push('-i', p.url)
  // 最高画質/音質の program を選ぶ（未選択なら ffmpeg 既定）。映像+音声をまとめてコピーコンテナへ。
  if (p.programIndex !== null) args.push('-map', `0:p:${p.programIndex}`)
  args.push('-sn', '-c', 'copy', p.outputPath)
  return args
}

/**
 * 貼り付けた HLS（master.m3u8）を ffmpeg で**劣化なし(-c copy)**保存する。
 * master から最高 BANDWIDTH の変種を選び、映像を含めば .mp4、音声のみなら .m4a で保存する。
 * 署名トークン付き URL はそのまま ffmpeg に渡す。
 */
export async function recordHlsUrl(p: HlsDownloadParams): Promise<HlsDownloadResult> {
  const masterText = await fetchManifest(p.url, p.signal, p.headers)
  const selection = pickBestHlsVariant(masterText)
  const outputPath = resolve(p.outputDir, hlsOutputName(p.name, selection.isVideo))
  await mkdir(dirname(outputPath), { recursive: true })

  // 進捗% の分母（総尺秒）。選んだ変種のメディアプレイリストの #EXTINF 合計。取得不能なら 0（不定表示）。
  let totalSec = 0
  let onStdout: ((chunk: string) => void) | undefined
  if (p.onProgress) {
    try {
      const variant = pickBestVariantUrl(masterText, p.url)
      totalSec = sumExtinf(variant ? await fetchManifest(variant.url, p.signal, p.headers) : masterText)
    } catch {
      totalSec = 0
    }
    onStdout = makeFfmpegProgress(totalSec, p.onProgress)
  }

  const args = buildHlsFfmpegArgs({
    url: p.url,
    outputPath,
    headers: p.headers,
    withProgress: p.onProgress !== undefined,
    programIndex: selection.programIndex,
  })
  await runProcess(p.ffmpegPath, args, {}, onStdout, p.signal)

  return { filePath: outputPath, isVideo: selection.isVideo }
}
