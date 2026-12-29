import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, rmSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { logger } from './logger'

// radiko の録音（タイムフリー・ライブ。外部の録音ツールは使わず Node で実装）。
// 局の stream XML にある timefree / areafree ごとの playlist_create_url を使う。タイムフリーは type=c の
// チャンクを取得して結合し、ライブは type=b を録る。
// 認証は rec_radiko_ts 準拠: v4 ログイン → auth1 → auth2 に radiko_session をクエリで渡す。
// 実測(2026-07)で自エリア(JP13)・他エリア(area-free) とも取得〜録音を確認済み。

const AUTH1_URL = 'https://radiko.jp/v2/api/auth1'
const AUTH2_URL = 'https://radiko.jp/v2/api/auth2'
const LOGIN_URL = 'https://radiko.jp/v4/api/member/login'
const streamXmlUrl = (stationId: string): string => `https://radiko.jp/v3/station/stream/pc_html5/${stationId}.xml`
// pc_html5 プレイヤーの公開フルキー（partial key 生成用）。
const FULLKEY = 'bcd151073c03b352e1ef2fd66c32209da9ca0afa'
const AUTH_HEADERS: Record<string, string> = {
  'X-Radiko-App': 'pc_html5',
  'X-Radiko-App-Version': '0.0.1',
  'X-Radiko-User': 'dummy_user',
  'X-Radiko-Device': 'pc',
}
/** タイムフリーは type=c チャンクで取得（一括=type=b は ffmpeg がライブ扱いで終端待ちになり停止するため）。 */
export const RADIKO_CHUNK_SECONDS = 300

/** チャンク取得の最大試行回数（回線瞬断・一時的な 5xx を吸収。1チャンクの失敗で番組全体を捨てない）。 */
export const RADIKO_CHUNK_MAX_ATTEMPTS = 4
const RADIKO_RETRY_BASE_MS = 1500

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * fn を最大 attempts 回試行する（失敗ごとに baseMs×試行番号 だけ待つ線形バックオフ）。全滅なら最後の例外を投げる。
 * radiko タイムフリーはアーカイブから取得するため、瞬断でも待って再取得すれば同じ内容を取り直せる。
 */
async function withRetry<T>(
  attempts: number,
  baseMs: number,
  onRetry: (attempt: number, error: unknown) => void,
  fn: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  let lastError: unknown
  for (let n = 1; n <= attempts; n++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      // キャンセルされたら、試し直さない。
      if (signal?.aborted) break
      if (n < attempts) {
        onRetry(n, error)
        await delay(baseMs * n)
      }
    }
  }
  throw lastError
}

export interface RadikoAuthResult {
  token: string
  /** auth2 が返す認証エリア（例 JP13）。ffmpeg の X-Radiko-AreaId に使う。 */
  areaId: string
}

/** ログイン応答 JSON から radiko_session を取り出す。 */
export function extractRadikoSession(loginBody: string): string {
  return loginBody.match(/"radiko_session"\s*:\s*"([^"]+)"/)?.[1] ?? ''
}

/** auth1 のキーオフセット/長さから partial key（base64）を作る。 */
export function buildPartialKey(offset: number, length: number): string {
  return Buffer.from(FULLKEY.slice(offset, offset + length)).toString('base64')
}

/**
 * radiko 認証。mail/password があればプレミアム(エリアフリー)ログインし、auth2 に radiko_session をクエリで渡す。
 * エリアフリーの肝は「auth2 の URL クエリに radiko_session を付ける」こと（cookie ではない）。
 */
export async function radikoAuth(mail?: string, password?: string): Promise<RadikoAuthResult> {
  let session = ''
  if (mail && password) {
    const res = await fetch(LOGIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ mail, pass: password }).toString(),
    })
    session = extractRadikoSession(await res.text())
    if (!session) {
      throw new Error('radiko プレミアムのログインに失敗しました（secrets.yaml のメール/パスワードを確認してください）')
    }
  }
  const r1 = await fetch(AUTH1_URL, { headers: AUTH_HEADERS })
  const token = r1.headers.get('x-radiko-authtoken') ?? ''
  const offset = Number(r1.headers.get('x-radiko-keyoffset'))
  const length = Number(r1.headers.get('x-radiko-keylength'))
  if (!token || !Number.isInteger(offset) || !Number.isInteger(length)) {
    throw new Error('radiko auth1 に失敗しました（認証トークンを取得できません）')
  }
  const partialKey = buildPartialKey(offset, length)
  const auth2Url = session ? `${AUTH2_URL}?radiko_session=${encodeURIComponent(session)}` : AUTH2_URL
  const r2 = await fetch(auth2Url, {
    headers: { ...AUTH_HEADERS, 'X-Radiko-AuthToken': token, 'X-Radiko-PartialKey': partialKey },
  })
  const area = (await r2.text()).trim()
  if (!r2.ok || !area.startsWith('JP')) {
    throw new Error(`radiko auth2 に失敗しました（エリア判定不可: ${area.slice(0, 40) || '空応答'}）`)
  }
  return { token, areaId: area.split(',')[0] }
}

/** 局 stream XML から timefree(＋指定 areafree)の /tf/ playlist_create_url を選ぶ。無ければ null。 */
export function pickTimefreeCreateUrl(streamXml: string, areaFree: boolean): string | null {
  const af = areaFree ? '1' : '0'
  for (const block of streamXml.match(/<url\b[\s\S]*?<\/url>/g) ?? []) {
    if (/timefree="1"/.test(block) && new RegExp(`areafree="${af}"`).test(block)) {
      const url = block.match(/<playlist_create_url>\s*([^<\s]+)\s*<\/playlist_create_url>/)?.[1]
      if (url && url.includes('/tf/')) return url
    }
  }
  return null
}

/**
 * この局・この会員種別ではタイムフリーの配信が無い（時間をおいても取れない）ことを表す例外。
 * 一時的な失敗（回線・5xx）とは区別し、ライブ録音が残っていれば「ライブのみ」で完了にするために使う。
 */
export class RadikoTimefreeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RadikoTimefreeUnavailableError'
  }
}

export async function getTimefreeCreateUrl(stationId: string, areaFree: boolean): Promise<string> {
  const res = await fetch(streamXmlUrl(stationId))
  if (!res.ok) throw new Error(`radiko 局ストリーム設定の取得に失敗: ${stationId} (${res.status})`)
  const url = pickTimefreeCreateUrl(await res.text(), areaFree)
  if (!url) {
    throw new RadikoTimefreeUnavailableError(
      `radiko タイムフリー配信URLが見つかりません: ${stationId} (areafree=${areaFree ? 1 : 0})`,
    )
  }
  return url
}

/** 局 stream XML から live(timefree=0)の /so/ playlist_create_url を選ぶ（areafree 指定）。無ければ null。 */
export function pickLiveCreateUrl(streamXml: string, areaFree: boolean): string | null {
  const af = areaFree ? '1' : '0'
  for (const block of streamXml.match(/<url\b[\s\S]*?<\/url>/g) ?? []) {
    if (/timefree="0"/.test(block) && new RegExp(`areafree="${af}"`).test(block)) {
      const url = block.match(/<playlist_create_url>\s*([^<\s]+)\s*<\/playlist_create_url>/)?.[1]
      if (url && url.includes('/so/')) return url
    }
  }
  return null
}

export async function getLiveCreateUrl(stationId: string, areaFree: boolean): Promise<string> {
  const res = await fetch(streamXmlUrl(stationId))
  if (!res.ok) throw new Error(`radiko 局ストリーム設定の取得に失敗: ${stationId} (${res.status})`)
  const url = pickLiveCreateUrl(await res.text(), areaFree)
  if (!url) throw new Error(`radiko ライブ配信URLが見つかりません: ${stationId} (areafree=${areaFree ? 1 : 0})`)
  return url
}

/** ライブ（type=b）のプレイリスト URL を組み立てる。lsid は 1 回の録音ごとのランダム ID。 */
export function buildLiveUrl(createUrl: string, stationId: string, lsid: string): string {
  const q = new URLSearchParams({ station_id: stationId, l: '15', lsid, type: 'b' })
  return `${createUrl}?${q.toString()}`
}

/** YYYYMMDDHHMMSS（JST 実時刻）→ UNIX 秒。実行機の TZ に依存しない。 */
export function ftToUnix(ft: string): number {
  const y = Number(ft.slice(0, 4))
  const mo = Number(ft.slice(4, 6))
  const d = Number(ft.slice(6, 8))
  const h = Number(ft.slice(8, 10))
  const mi = Number(ft.slice(10, 12))
  const s = Number(ft.slice(12, 14) || '0')
  return Math.floor(Date.UTC(y, mo - 1, d, h, mi, s) / 1000) - 9 * 3600
}

/** UNIX 秒 → YYYYMMDDHHMMSS（JST 実時刻）。 */
export function unixToFt(unix: number): string {
  const d = new Date((unix + 9 * 3600) * 1000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
}

export interface RadikoChunk {
  seekFt: string
  endFt: string
  length: number
}

/** [startFt, endFt) を最大 chunkSeconds 秒のチャンクに分割する。 */
export function splitIntoChunks(startFt: string, endFt: string, chunkSeconds = RADIKO_CHUNK_SECONDS): RadikoChunk[] {
  const start = ftToUnix(startFt)
  const end = ftToUnix(endFt)
  const chunks: RadikoChunk[] = []
  for (let seek = start; seek < end; seek += chunkSeconds) {
    const length = Math.min(chunkSeconds, end - seek)
    chunks.push({ seekFt: unixToFt(seek), endFt: unixToFt(seek + length), length })
  }
  return chunks
}

/** type=c チャンク取得用のプレイリスト URL を組み立てる。start_at/ft は番組開始で固定、seek/end_at/l がチャンク毎。 */
export function buildChunkUrl(
  createUrl: string,
  stationId: string,
  programFt: string,
  chunk: RadikoChunk,
  lsid: string,
): string {
  const q = new URLSearchParams({
    station_id: stationId,
    start_at: programFt,
    ft: programFt,
    seek: chunk.seekFt,
    end_at: chunk.endFt,
    to: chunk.endFt,
    l: String(chunk.length),
    lsid,
    type: 'c',
  })
  return `${createUrl}?${q.toString()}`
}

export interface RadikoTimefreeParams {
  stationId: string
  /** 番組開始 YYYYMMDDHHMMSS（JST） */
  ft: string
  /** 番組終了 YYYYMMDDHHMMSS（JST） */
  to: string
  /** 保存先ディレクトリ */
  outputDir: string
  /** 保存ファイル名（拡張子なし。.m4a を付与） */
  fileName: string
  ffmpegPath: string
  /** プレミアム会員メール/パスワード（エリアフリー。secrets.yaml）。無指定なら自エリアのみ。 */
  mail?: string
  password?: string
  /** エリアフリーの配信を使うか。省略時はログイン情報の有無で決める。 */
  areaFree?: boolean
  /** abort で録音を止める */
  signal?: AbortSignal
  /** 区切り 1 つを取得するたびに呼ぶ（done / total）。 */
  onProgress?: (done: number, total: number) => void
}

/**
 * radiko タイムフリーを type=c チャンクで取得し、ffmpeg で無劣化(-c copy)結合して .m4a 保存する。
 * プレミアム(mail/password)があれば areafree エンドポイントを使い自/他エリアとも録れる。出力パスを返す。
 */
export async function recordRadikoTimefree(p: RadikoTimefreeParams): Promise<string> {
  const outputDir = resolve(p.outputDir)
  await mkdir(outputDir, { recursive: true })
  const outputPath = join(outputDir, `${p.fileName}.m4a`)

  // タイムフリー30 だけの契約はログインするがエリアフリーではないので、呼び出し側が指定する。
  const areaFree = p.areaFree ?? Boolean(p.mail && p.password)
  const auth = await radikoAuth(p.mail, p.password)
  const createUrl = await getTimefreeCreateUrl(p.stationId, areaFree)
  const chunks = splitIntoChunks(p.ft, p.to)
  if (chunks.length === 0) throw new Error(`radiko 録音の時間範囲が不正です（ft=${p.ft} to=${p.to}）`)
  const lsid = randomBytes(16).toString('hex')
  const authHeader = `X-Radiko-Authtoken: ${auth.token}\r\nX-Radiko-AreaId: ${auth.areaId}`

  const tmp = await mkdtemp(join(tmpdir(), 'hinaroku-radiko-'))
  try {
    const chunkFiles: string[] = []
    for (let i = 0; i < chunks.length; i++) {
      const chunkFile = join(tmp, `chunk${i}.m4a`)
      const url = buildChunkUrl(createUrl, p.stationId, p.ft, chunks[i], lsid)
      // rec_radiko_ts 準拠: -http_seekable/-seekable 0 で Range を抑止（ffmpeg>=4.3）、ADTS→ASC 変換で m4a 化。
      // 回線瞬断・一時エラーは番組全体を捨てず、チャンク単位でリトライして粘る（打切りは試行上限）。
      // これでも全滅したら throw → 予約は failed になり、タイムフリー期限(30日)内なら次バッチで丸ごと再取得される。
      await withRetry(
        RADIKO_CHUNK_MAX_ATTEMPTS,
        RADIKO_RETRY_BASE_MS,
        (attempt, error) =>
          logger.warn(
            `radiko チャンク ${i + 1}/${chunks.length} 取得失敗（${attempt}/${RADIKO_CHUNK_MAX_ATTEMPTS} 回目）→ リトライ`,
            error instanceof Error ? error.message : String(error),
          ),
        () =>
          runFfmpeg(
            p.ffmpegPath,
            [
              '-nostdin',
              '-loglevel',
              'error',
              '-fflags',
              '+discardcorrupt',
              '-headers',
              authHeader,
              '-http_seekable',
              '0',
              '-seekable',
              '0',
              '-i',
              url,
              '-acodec',
              'copy',
              '-vn',
              '-bsf:a',
              'aac_adtstoasc',
              '-y',
              chunkFile,
            ],
            p.signal,
          ),
        p.signal,
      )
      chunkFiles.push(chunkFile)
      p.onProgress?.(i + 1, chunks.length)
    }
    // 無劣化結合（concat デマクサ）。Windows でも通るよう filelist はスラッシュ区切りにする。
    const listFile = join(tmp, 'concat.txt')
    const listBody = chunkFiles.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n')
    await writeFile(listFile, listBody, 'utf8')
    await runFfmpeg(
      p.ffmpegPath,
      ['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-y', outputPath],
      p.signal,
    )
    return outputPath
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

/**
 * 既存ファイルを上書きしない保存先パスを返す。`<name>.<ext>` が無ければそれ、あれば `<name> (2).<ext>`、`(3)`… 。
 * 放送中に録ったファイルを、あとから同名で取得するタイムフリーが消さないための安全弁。
 */
export function uniqueOutputPath(dir: string, name: string, ext: string): string {
  let candidate = join(dir, `${name}.${ext}`)
  for (let n = 2; existsSync(candidate); n++) candidate = join(dir, `${name} (${n}).${ext}`)
  return candidate
}

export interface RadikoLiveParams {
  /** abort で録音を止める */
  signal?: AbortSignal
  stationId: string
  /** 今から録る秒数（番組終了までの残り＋余裕）。 */
  durationSec: number
  /** 保存先ディレクトリ */
  outputDir: string
  /** 保存ファイル名（拡張子なし。.m4a を付与。同名があれば番号を付けて上書きしない） */
  fileName: string
  ffmpegPath: string
  /** プレミアム会員メール/パスワード（エリアフリー）。無指定なら自エリアのみ。 */
  mail?: string
  password?: string
  /** エリアフリーの配信を使うか。省略時はログイン情報の有無で決める。 */
  areaFree?: boolean
}

/** ライブ録音の再接続の上限と間隔。 */
export const RADIKO_LIVE_MAX_ATTEMPTS = 5
const RADIKO_LIVE_RETRY_DELAY_MS = 5000
/** 残りがこの秒数未満なら、切れても再接続しない（番組の終わり際で細切れのファイルを作らない）。 */
const RADIKO_LIVE_MIN_REMAINING_SEC = 15

export interface LiveCaptureDeps {
  /** 中断されたら true（再接続しない） */
  aborted?: () => boolean
  /** 1 回分の録音（認証・URL 取得・ffmpeg）。切断・失敗なら例外。 */
  capture: (outputPath: string, seconds: number) => Promise<void>
  /** 次の保存先（同名があれば番号を付けた新しいパス）。 */
  nextPath: () => string
  /** 保存されたファイルの大きさ（無ければ 0）。 */
  fileSize: (path: string) => number
  /** 中身の無いファイルを消す。 */
  remove: (path: string) => void
  now: () => number
  sleep: (ms: number) => Promise<void>
  onRetry?: (attempt: number, error: unknown) => void
}

/**
 * 終了時刻まで録り続ける。途中で切れたら（例外、または予定より早い終了）、残りの時間を別ファイルに再接続して録る。
 * 途中まで録れたファイルも捨てずに返す（音が欠けた区間をまたいで結合はしない）。1 つも録れなければ最後のエラーを投げる。
 */
export async function captureLiveWithRetry(
  durationSec: number,
  deps: LiveCaptureDeps,
  opts: { maxAttempts?: number; retryDelayMs?: number; minRemainingSec?: number } = {},
): Promise<string[]> {
  const maxAttempts = opts.maxAttempts ?? RADIKO_LIVE_MAX_ATTEMPTS
  const retryDelayMs = opts.retryDelayMs ?? RADIKO_LIVE_RETRY_DELAY_MS
  const minRemainingSec = opts.minRemainingSec ?? RADIKO_LIVE_MIN_REMAINING_SEC
  const endAt = deps.now() + durationSec * 1000
  const remainingSec = (): number => Math.ceil((endAt - deps.now()) / 1000)
  const files: string[] = []
  let lastError: unknown = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const seconds = remainingSec()
    if (deps.aborted?.()) break
    // 最初の 1 回は残りが短くても録る。再接続は残りが十分あるときだけ。
    if (seconds < (attempt === 1 ? 1 : minRemainingSec)) break
    const path = deps.nextPath()
    let error: unknown = null
    try {
      await deps.capture(path, seconds)
    } catch (e) {
      error = e
    }
    if (deps.fileSize(path) > 0) files.push(path)
    else deps.remove(path)
    const left = remainingSec()
    if (!error && left < minRemainingSec) break // 終了時刻まで録れた
    if (deps.aborted?.()) break
    lastError = error ?? new Error('ライブ配信が予定より早く終了しました')
    if (attempt >= maxAttempts || left < minRemainingSec) break
    deps.onRetry?.(attempt, lastError)
    await deps.sleep(retryDelayMs)
  }
  // 中断は失敗にしない。
  if (files.length === 0 && !deps.aborted?.())
    throw lastError ?? new Error('ライブ録音で保存できたファイルがありません')
  return files
}

/**
 * radiko のライブ配信を今から durationSec 秒、ffmpeg で無劣化(-c copy)録音して .m4a 保存する。保存したパスを返す。
 * 放送中の番組を途中から録るために使う。タイムフリーとは別ファイルで、既存ファイルは上書きしない。
 * 途中で切れたら（回線断・認証切れなど）、認証からやり直して残りの時間を別ファイル（… (2).m4a）に録る。
 */
export async function recordRadikoLive(p: RadikoLiveParams): Promise<string[]> {
  if (!(p.durationSec > 0)) throw new Error(`radiko ライブ録音の秒数が不正です（${p.durationSec}）`)
  const outputDir = resolve(p.outputDir)
  await mkdir(outputDir, { recursive: true })
  const areaFree = p.areaFree ?? Boolean(p.mail && p.password)

  const capture = async (outputPath: string, seconds: number): Promise<void> => {
    // 再接続のたびに認証し直す（長い番組でトークンが切れても続けられるように）。
    const auth = await radikoAuth(p.mail, p.password)
    const createUrl = await getLiveCreateUrl(p.stationId, areaFree)
    const url = buildLiveUrl(createUrl, p.stationId, randomBytes(16).toString('hex'))
    const authHeader = `X-Radiko-Authtoken: ${auth.token}\r\nX-Radiko-AreaId: ${auth.areaId}`
    // -t で録音時間を区切る。ADTS→ASC 変換で m4a 化（タイムフリーと同じ）。-y は付けない（上書きしない）。
    await runFfmpeg(
      p.ffmpegPath,
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-fflags',
        '+discardcorrupt',
        '-headers',
        authHeader,
        '-http_seekable',
        '0',
        '-seekable',
        '0',
        '-i',
        url,
        '-t',
        String(seconds),
        '-acodec',
        'copy',
        '-vn',
        '-bsf:a',
        'aac_adtstoasc',
        outputPath,
      ],
      p.signal,
    )
  }

  return captureLiveWithRetry(p.durationSec, {
    capture,
    nextPath: () => uniqueOutputPath(outputDir, p.fileName, 'm4a'),
    fileSize: (path) => (existsSync(path) ? statSync(path).size : 0),
    remove: (path) => {
      if (existsSync(path)) rmSync(path, { force: true })
    },
    now: () => Date.now(),
    aborted: () => p.signal?.aborted === true,
    sleep: delay,
    onRetry: (attempt, error) =>
      logger.warn(
        `radiko ライブ録音が途中で切れたため再接続します（${attempt}/${RADIKO_LIVE_MAX_ATTEMPTS} 回目）`,
        error instanceof Error ? error.message : String(error),
      ),
  })
}

/** ffmpeg を実行し、非0終了なら stderr 末尾付きで reject する。 */
function runFfmpeg(ffmpegPath: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()))
    // 中断されたら ffmpeg を止める（予約のキャンセル）。
    const stop = (): void => {
      child.kill()
    }
    if (signal?.aborted) stop()
    else signal?.addEventListener('abort', stop, { once: true })
    child.on('error', reject)
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop)
      if (code === 0) resolvePromise()
      else reject(new Error(`ffmpeg が異常終了しました (code=${code}): ${stderr.slice(-300).trim()}`))
    })
  })
}
