import { stationFilter } from './station-availability'
import type { Config, Secrets } from './config'
import { effectiveRadikoPlan, planHasAreaFree } from './radiko-plan'
import {
  getSavedRadikoPlan,
  claimReservation,
  getReservation,
  getNhkAreas,
  getOutputDir,
  isInHistory,
  isRecorded,
  listReservations,
  markRecorded,
  setReservationProgress,
  OUTPUT_SUBDIRS,
  reservationRecordKey,
  updateReservationStatus,
  type DB,
  type ReservationRow,
} from './db'
import { failureReason, INTERRUPTED } from './failure-reason'
import { followSchedule, FOLLOW_UP_LIMIT_MS, isRetryDue, verifyTime, type FetchDay } from './guide-refresh'
import { logger } from './logger'
import { resolveNhkHlsArea } from './nhk-areas'
import { fetchNhkHlsUrl } from './nhk-stream'
import type { Source } from './types'
import { join, resolve } from 'node:path'
import { recordNhk } from '../recorder'
import { folderNameFor, sanitizeForFilename } from '../downloader'
import { RadikoTimefreeUnavailableError, recordRadikoLive, recordRadikoTimefree } from './radiko'
import { spawnRecordOne } from './record-spawn'

/** radiko タイムフリーの遡及可能日数（放送後この日数を過ぎると録音不可） */
export const RADIKO_TIMEFREE_DAYS = 30

/** 録音中のキャンセルを確かめる間隔。 */
const CANCEL_POLL_MS = 2000

/** radiko ライブ録音は、番組終了からこの秒数だけ余分に録る（時刻ズレ吸収）。 */
export const RADIKO_LIVE_TAIL_SEC = 10

/** radiko は、番組終了からこの時間をおいてタイムフリーを保存する。 */
export const RADIKO_SAVE_DELAY_MS = 2 * 60_000

// NHK はリアルタイム録音（タイムフリー無し）。実行機とのわずかな時刻ズレを吸収するため、
// 放送開始の 30 秒前から録音を始め、放送終了の 30 秒後まで録る（±30秒バッファ）。
export const NHK_LEAD_SEC = 30
export const NHK_TAIL_SEC = 30

export type RecordDecision =
  | 'record'
  | 'record-live' // radiko: 放送中でライブ未録音 → 今からライブ録音（別プロセス）。終了後にタイムフリーも保存する
  | 'skip-not-ended' // radiko: 放送終了前（タイムフリー確定待ち）→ pending 継続
  | 'skip-future' // NHK: 放送開始前 → pending 継続
  | 'skip-missed' // 期限切れ（radiko タイムフリー超過／NHK 放送終了済） → skipped
  | 'skip-recorded' // 既に録音済み
  | 'skip-no-tool' // ffmpeg 未設定（radiko タイムフリーのチャンク結合に必須） → pending 継続

/** YYYYMMDDHHMMSS（JST 実時刻）を Date に。実行機のローカル TZ=JST 前提。不正なら null。 */
export function stampToDate(stamp: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
}

/**
 * NHK ライブ録音の録音ウィンドウ。開始=ft−30秒、終了=to＋30秒（時刻ズレ吸収バッファ）。
 * 実際の録音は「起動時刻(now)から end まで」を録るので、予約時刻(=start)に起動できれば頭 30 秒も入る。
 * ft/to が不正なら null。
 */
export function nhkRecordWindow(res: {
  ft: string
  to_time: string
}): { start: Date; end: Date; durationSec: number } | null {
  const start0 = stampToDate(res.ft)
  const end0 = stampToDate(res.to_time)
  if (!start0 || !end0) return null
  const start = new Date(start0.getTime() - NHK_LEAD_SEC * 1000)
  const end = new Date(end0.getTime() + NHK_TAIL_SEC * 1000)
  const durationSec = Math.max(1, Math.round((end.getTime() - start.getTime()) / 1000))
  return { start, end, durationSec }
}

/**
 * radiko 保存ファイル名: `番組名_局_YYYYMMDDHHMM`（秒は落とす）。
 * 番組名は保存名用サニタイズ（空白・日本語は保持、Windows 禁止文字は全角化）。空なら局IDで代替。
 */
export function radikoFileName(res: Pick<ReservationRow, 'title' | 'station_id' | 'ft'>): string {
  const title = sanitizeForFilename(res.title) || res.station_id
  return `${title}_${res.station_id}_${res.ft.slice(0, 12)}`
}

/** radiko の番組ごとの保存フォルダ名。番組名が空なら局ID。 */
export function radikoDirName(res: Pick<ReservationRow, 'title' | 'station_id'>): string {
  return folderNameFor(res.title, res.station_id)
}

/** 保存パス全体の上限。Windows の MAX_PATH(260) から余裕を引いた値（超えると ffmpeg や再生ソフトが失敗する）。 */
export const MAX_PATH_LENGTH = 250
/** キーワードフォルダ名の最大長（OR 指定などでキーワードは長くなり得る）。 */
const MAX_KEYWORD_FOLDER_LENGTH = 40
/**
 * radiko で保存名の後ろに付き得る最長の部分（ライブ録音の再接続で増えるファイル）。
 * ライブとタイムフリーが同じフォルダ名になるよう、長さの計算には常にこれを含める。
 */
const LONGEST_RADIKO_TAIL = '_ライブ (99).m4a'

/** 名前を max 文字に切る。絵文字の片割れと、末尾に残る空白・ドットは落とす。 */
function clipName(name: string, max: number): string {
  return sanitizeForFilename(name.slice(0, max).replace(/[\uD800-\uDBFF]$/, ''))
}

/** キーワード予約の上位フォルダ名。手動予約はキーワードに紐づかないので空文字（フォルダを作らない）。 */
export function keywordDirName(res: Pick<ReservationRow, 'matched_keyword' | 'matched_field'>): string {
  if (res.matched_field === 'manual') return ''
  return clipName(folderNameFor(res.matched_keyword, ''), MAX_KEYWORD_FOLDER_LENGTH)
}

/** パス長の超過分だけ name を縮める（min 文字は残す）。 */
function shrinkName(name: string, excess: number, min: number): string {
  return excess > 0 ? clipName(name, Math.max(min, name.length - excess)) : name
}

/**
 * radiko の保存先: `baseDir/キーワード/番組名/番組名_局_YYYYMMDDHHMM.m4a`。
 * 全体が長すぎる場合は、キーワードフォルダ → 番組フォルダ → ファイル名の番組名の順に縮める。
 */
export function radikoOutputTarget(
  baseDir: string,
  res: Pick<ReservationRow, 'title' | 'station_id' | 'ft' | 'matched_keyword' | 'matched_field'>,
): { outputDir: string; fileName: string } {
  const base = resolve(baseDir)
  const suffix = `_${res.station_id}_${res.ft.slice(0, 12)}`
  let keyword = keywordDirName(res)
  let program = radikoDirName(res)
  let title = sanitizeForFilename(res.title) || res.station_id
  const excess = (): number =>
    join(base, keyword, program, `${title}${suffix}${LONGEST_RADIKO_TAIL}`).length - MAX_PATH_LENGTH
  keyword = shrinkName(keyword, excess(), 10)
  program = shrinkName(program, excess(), 20)
  title = shrinkName(title, excess(), 20)
  return { outputDir: join(base, keyword, program), fileName: `${title}${suffix}` }
}

/** NHK の保存先: `baseDir/キーワード/nhk_局_YYYYMMDDHHMMSS.m4a`。 */
export function nhkOutputPath(
  baseDir: string,
  res: Pick<ReservationRow, 'station_id' | 'ft' | 'matched_keyword' | 'matched_field'>,
): string {
  const base = resolve(baseDir)
  const fileName = `nhk_${res.station_id}_${res.ft}.m4a`
  const keyword = keywordDirName(res)
  return join(base, shrinkName(keyword, join(base, keyword, fileName).length - MAX_PATH_LENGTH, 10), fileName)
}

export interface DecideOptions {
  /** ffmpeg のパスが設定済みか（radiko タイムフリーはチャンクの結合に ffmpeg を使う） */
  hasFfmpeg: boolean
  timefreeDays: number
  /** radiko: 放送中のライブ録音が済んでいるか（済んでいれば、終了までは何もせず待つ）。 */
  liveRecorded?: boolean
}

export function recordedKeyword(res: Pick<ReservationRow, 'matched_keyword' | 'matched_field'>): string {
  return res.matched_field === 'manual' ? '' : res.matched_keyword
}

/** radiko のライブ録音の記録キー（タイムフリーの記録キーとは別。ファイルも別名で、互いに上書きしない）。 */
export function liveRecordKey(res: ReservationRow): string {
  return `${reservationRecordKey(res)}|live`
}

/**
 * 予約が「いま放送中」か（開始済みで終了前）。NHK は前後 30 秒の録音ウィンドウで判定する。
 * 放送中の予約は、予約した直後に録音を始める対象になる。
 */
export function isOnAirReservation(res: Pick<ReservationRow, 'source' | 'ft' | 'to_time'>, now: Date): boolean {
  if (res.source === 'nhk') {
    const win = nhkRecordWindow(res)
    return win !== null && win.start <= now && now <= win.end
  }
  if (res.source === 'radiko') {
    const start = stampToDate(res.ft)
    const end = stampToDate(res.to_time)
    return start !== null && end !== null && start <= now && now < end
  }
  return false
}

/**
 * 予約を「いま録音すべきか」を判定する純関数。
 * - radiko: 放送中はライブ録音（未録音なら 'record-live'）。放送終了後〜期限内はタイムフリーで録音。期限切れは skip。
 * 　　　　　　ライブとタイムフリーは別ファイルで、タイムフリーはライブの録音を上書きしない。
 * - NHK: タイムフリー無し。放送中(now∈[開始,終了])のみライブ録音。開始前は待機、終了後は取り逃し。
 */
export function decideRecording(res: ReservationRow, now: Date, opts: DecideOptions): RecordDecision {
  const start = stampToDate(res.ft)
  const end = stampToDate(res.to_time)

  if (res.source === 'radiko') {
    if (!opts.hasFfmpeg) return 'skip-no-tool'
    if (!end) return 'skip-not-ended' // 終了時刻不明は安全側で待機
    if (now >= end && now.getTime() - end.getTime() < RADIKO_SAVE_DELAY_MS) return 'skip-not-ended'
    if (now < end) {
      // 放送中ならライブ録音（まだ録っていなければ）。開始前・ライブ録音済みは、終了（タイムフリー確定）まで待つ。
      return start && now >= start && !opts.liveRecorded ? 'record-live' : 'skip-not-ended'
    }
    const ageDays = (now.getTime() - end.getTime()) / 86_400_000
    if (ageDays > opts.timefreeDays) return 'skip-missed'
    return 'record'
  }

  if (res.source === 'nhk') {
    if (!start) return 'skip-future'
    const finish = end ?? start
    if (now < start) return 'skip-future'
    if (now > finish) return 'skip-missed'
    return 'record'
  }

  // podcast 等はこのパイプライン対象外（downloader 側で扱う）
  return 'skip-future'
}

export function usesAreaFree(db: DB, secrets: Secrets): boolean {
  const hasAccount = Boolean(secrets.radiko.mail && secrets.radiko.password)
  return planHasAreaFree(effectiveRadikoPlan(getSavedRadikoPlan(db), hasAccount))
}

/**
 * キャンセル済み予約を予約中(pending)に戻せるか。基本ルール: 現在時刻 ≤ 番組終了(to_time) なら戻せる。
 * radiko はタイムフリーなので終了後でも 30 日窓内なら戻せる。to_time 不明は許可（判断材料が無いので通す）。
 */
export function canRestoreReservation(res: Pick<ReservationRow, 'source' | 'to_time'>, now: Date): boolean {
  const end = stampToDate(res.to_time)
  if (!end) return true
  if (now.getTime() <= end.getTime()) return true
  if (res.source === 'radiko') {
    const ageDays = (now.getTime() - end.getTime()) / 86_400_000
    return ageDays <= RADIKO_TIMEFREE_DAYS
  }
  return false
}

export interface RecordRunResult {
  recorded: number
  failed: number
  skipped: number
  pending: number
  /** 放送中の番組のライブ録音を、別プロセスで開始した件数。 */
  live: number
}

/**
 * 録音は別プロセスなので、キャンセルは予約の状態を見て知る。キャンセル後すぐ戻されて別のプロセスが
 * 録音し直した場合（claimed_at が変わる）も、こちらは止める。
 */
function watchCancel(db: DB, id: number) {
  const claimed = getReservation(db, id)?.claimed_at
  const abort = new AbortController()
  const isCanceled = (): boolean => {
    const current = getReservation(db, id)
    return !current || current.status === 'canceled' || current.claimed_at !== claimed
  }
  const timer = setInterval(() => {
    if (isCanceled()) abort.abort()
  }, CANCEL_POLL_MS)
  return { signal: abort.signal, isCanceled, stop: () => clearInterval(timer) }
}

/**
 * 確保済み(status='recording')の radiko 予約を、放送中のライブ配信から今から番組終了まで録音する。
 * タイムフリーとは別ファイル（`…_ライブ`）で、既存ファイルは上書きしない。録音後は予約を pending に戻し、
 * 放送終了後の次回実行でタイムフリーも保存する（ライブの録音は残す）。ライブの失敗でタイムフリーは諦めない。
 */
async function recordRadikoLiveClaimed(
  db: DB,
  config: Config,
  secrets: Secrets,
  res: ReservationRow,
  now: Date,
  end: Date,
): Promise<'live' | 'failed' | 'canceled'> {
  const liveKey = liveRecordKey(res)
  if (isRecorded(db, 'radiko', liveKey)) {
    updateReservationStatus(db, res.id, 'pending')
    return 'live'
  }
  const cancel = watchCancel(db, res.id)
  try {
    const durationSec = Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 1000) + RADIKO_LIVE_TAIL_SEC)
    const target = radikoOutputTarget(getOutputDir(db, config.output_dir, OUTPUT_SUBDIRS.radiko), res)
    const filePaths = await recordRadikoLive({
      signal: cancel.signal,
      stationId: res.station_id,
      durationSec,
      outputDir: target.outputDir,
      fileName: `${target.fileName}_ライブ`,
      ffmpegPath: config.tools.ffmpeg_path,
      mail: secrets.radiko.mail || undefined,
      password: secrets.radiko.password || undefined,
      areaFree: usesAreaFree(db, secrets),
    })
    if (cancel.isCanceled()) {
      // 途中までのファイルは残すが、録音履歴には載せない。
      logger.info(`ライブ録音をキャンセル radiko/${res.station_id}/${res.ft}「${res.title}」`, { files: filePaths })
      return 'canceled'
    }
    // 途中で切れて再接続した場合はファイルが複数になる。すべて録音履歴に残す（1 件目が「ライブ録音済み」の記録）。
    filePaths.forEach((filePath, i) => {
      markRecorded(db, {
        source: 'radiko',
        key: i === 0 ? liveKey : `${liveKey}#${i + 1}`,
        stationId: res.station_id,
        stationName: res.station_name,
        broadcastAt: res.ft,
        keyword: recordedKeyword(res),
        title: i === 0 ? `${res.title}（ライブ）` : `${res.title}（ライブ ${i + 1}）`,
        filePath,
      })
    })
    updateReservationStatus(db, res.id, 'pending')
    logger.info(`ライブ録音完了 radiko/${res.station_id}/${res.ft}「${res.title}」`, { files: filePaths.length })
    return 'live'
  } catch (error) {
    if (cancel.isCanceled()) return 'canceled'
    // ライブ録音の失敗は、放送終了後のタイムフリー保存を妨げない（pending に戻す。放送中なら次回実行で再試行）。
    updateReservationStatus(db, res.id, 'pending')
    logger.error(
      `ライブ録音失敗 radiko/${res.station_id}/${res.ft}「${res.title}」`,
      error instanceof Error ? error.message : String(error),
    )
    return 'failed'
  } finally {
    cancel.stop()
  }
}

/**
 * 確保済み(status='recording')の予約1件を実際に録音し、成否でステータスを更新する。
 * radiko=放送中はライブ録音、放送終了後はタイムフリー（Node内製・ffmpeg結合） / NHK=ffmpegライブ（予約時刻起動）。
 * ポーリングと record-one（予約時刻起動）の共通処理。呼ぶ前に claimReservation で確保しておくこと。
 * 'live' は「ライブ録音を保存した（予約は終了後のタイムフリー待ち）」。
 */
export async function recordClaimedReservation(
  db: DB,
  config: Config,
  secrets: Secrets,
  res: ReservationRow,
  now: Date,
): Promise<'recorded' | 'failed' | 'live' | 'canceled'> {
  const source = res.source as Source
  const key = reservationRecordKey(res)
  if (isInHistory(db, source, key)) {
    updateReservationStatus(db, res.id, 'recorded')
    return 'recorded'
  }
  if (source === 'radiko') {
    const end = stampToDate(res.to_time)
    if (end && now < end) return recordRadikoLiveClaimed(db, config, secrets, res, now, end)
  }
  // 保存先は UI（設定画面）優先・未設定なら config.yaml。種類別サブフォルダ（radiko / NHKラジオ）に分けて保存。
  const cancel = watchCancel(db, res.id)
  try {
    let filePath: string
    if (source === 'radiko') {
      // radiko タイムフリーを Node 実装の録音器（lib/radiko.ts）で取得する。
      // プレミアム(secrets)があればエリアフリーで他エリア局も録れる。
      filePath = await recordRadikoTimefree({
        stationId: res.station_id,
        ft: res.ft,
        to: res.to_time,
        // キーワード → 番組のサブフォルダに分けて保存する。保存名: 番組名_局_YYYYMMDDHHMM（分まで）。
        ...radikoOutputTarget(getOutputDir(db, config.output_dir, OUTPUT_SUBDIRS.radiko), res),
        ffmpegPath: config.tools.ffmpeg_path,
        mail: secrets.radiko.mail || undefined,
        password: secrets.radiko.password || undefined,
        areaFree: usesAreaFree(db, secrets),
        signal: cancel.signal,
        // 最後の結合があるので、取得が終わっても 99% までにする。
        onProgress: (done, total) => setReservationProgress(db, res.id, Math.min(99, Math.round((done / total) * 100))),
      })
    } else {
      const win = nhkRecordWindow(res)
      // 起動時刻(now)から to+30秒まで録る。予約時刻(ft-30秒)に起動できていれば頭30秒も含む。
      const durationSec = win ? Math.max(1, Math.round((win.end.getTime() - now.getTime()) / 1000)) : 0
      // 番組の地域（予約に記録済み）の配信を聴く。配信が無い地域なら、設定の地域のうち配信のあるものを使う。
      const nhkArea = resolveNhkHlsArea(res.area_id, [...getNhkAreas(db), ...config.nhk.areas])
      const hlsUrl = await fetchNhkHlsUrl(nhkArea, res.station_id)
      filePath = await recordNhk({
        ffmpegPath: config.tools.ffmpeg_path,
        hlsUrl,
        durationSec,
        outputPath: nhkOutputPath(getOutputDir(db, config.output_dir, OUTPUT_SUBDIRS.nhk), res),
      })
    }
    // 保存の直前にキャンセルされた分は、録音履歴に載せない。
    if (cancel.isCanceled()) return 'canceled'
    markRecorded(db, {
      source,
      key,
      stationId: res.station_id,
      stationName: res.station_name,
      broadcastAt: res.ft,
      keyword: recordedKeyword(res),
      title: res.title,
      filePath,
    })
    updateReservationStatus(db, res.id, 'recorded')
    logger.info(`録音完了 ${source}/${res.station_id}/${res.ft}「${res.title}」`)
    return 'recorded'
  } catch (error) {
    if (cancel.isCanceled()) return 'canceled'
    // このアカウント・この局ではタイムフリーが取れない場合でも、ライブ録音が残っていればそれで完了とする
    // （一時的な失敗ではないので、毎回失敗で再試行し続けない）。
    if (
      source === 'radiko' &&
      error instanceof RadikoTimefreeUnavailableError &&
      isRecorded(db, 'radiko', liveRecordKey(res))
    ) {
      updateReservationStatus(db, res.id, 'recorded')
      logger.info(`タイムフリー不可のため、ライブ録音のみで完了 radiko/${res.station_id}/${res.ft}「${res.title}」`)
      return 'recorded'
    }
    updateReservationStatus(db, res.id, 'failed', now, failureReason(error, usesAreaFree(db, secrets)))
    logger.error(
      `録音失敗 ${source}/${res.station_id}/${res.ft}「${res.title}」`,
      error instanceof Error ? error.message : String(error),
    )
    return 'failed'
  } finally {
    cancel.stop()
  }
}

/**
 * 次回予約の一覧に出すか。放送が終わった番組の録音中・録音待ちは録音履歴に出すので、ここには出さない。
 * キャンセルした予約は、戻せるように履歴を削除するまで残す。
 */
export function isUpcomingReservation(
  res: Pick<ReservationRow, 'status' | 'to_time' | 'hidden' | 'canceled_from'>,
  now: Date,
): boolean {
  if (res.status === 'canceled') {
    // 放送後に録音履歴の画面でキャンセルした分は、そちらに出す。
    const aired = (stampToDate(res.to_time) ?? now) < now
    return !res.hidden && !(res.canceled_from && aired)
  }
  if (res.status !== 'pending' && res.status !== 'recording') return false
  const end = stampToDate(res.to_time)
  return end === null || end > now
}

/** 放送は終わったが録音が始まっていない radiko の予約か（同時に録音する数の上限や、定期実行を待っている）。 */
export function isWaitingForRecording(res: Pick<ReservationRow, 'source' | 'status' | 'to_time'>, now: Date): boolean {
  if (res.source !== 'radiko' || res.status !== 'pending') return false
  const end = stampToDate(res.to_time)
  return end !== null && end <= now
}

/** 放送が終わって録音を待っている radiko の予約を 1 件確保する。同時に動く数の上限なら null。 */
export function claimWaitingReservation(db: DB, now: Date = new Date()): ReservationRow | null {
  for (const r of listReservations(db)) {
    if (r.source !== 'radiko' || r.status !== 'pending') continue
    const end = stampToDate(r.to_time)
    if (!end) continue
    const age = now.getTime() - end.getTime()
    if (age < RADIKO_SAVE_DELAY_MS || age > RADIKO_TIMEFREE_DAYS * 86_400_000) continue
    if (claimReservation(db, r.id, now)) return r
  }
  return null
}

/**
 * pending 予約のうち録音期に達したものを録音し、ステータスを更新する。
 * 録音の実処理は lib/radiko.ts（radiko タイムフリー）と recorder.ts（NHK ライブ = ffmpeg）に委譲。
 * 放送前・タイムフリー確定前は pending のまま残す。
 * NHK は予約時刻起動(record-one/schtasks)が主経路。これは保険（放送中に拾えれば +30秒側は担保）。
 */
export async function recordDueReservations(params: {
  db: DB
  config: Config
  secrets: Secrets
  now?: Date
  /** 放送中の予約のライブ録音を別プロセスで始める（既定は record-one を起動）。起動できたら true。テストで差し替える。 */
  startLive?: (id: number) => Promise<boolean>
  /** 失敗した回の再試行前に使う番組表の取得。テストで差し替える。 */
  fetchGuide?: FetchDay
}): Promise<RecordRunResult> {
  const { db, config, secrets } = params
  const now = params.now ?? new Date()
  const startLive = params.startLive ?? spawnRecordOne
  // radiko タイムフリーは Node 内製録音器（ffmpeg で結合）。ffmpeg さえあれば録音可能。
  const hasFfmpeg = config.tools.ffmpeg_path.trim().length > 0

  const result: RecordRunResult = { recorded: 0, failed: 0, skipped: 0, pending: 0, live: 0 }

  // 異常終了などで 'recording' のまま残った予約を回収（放送終了から十分経過していれば failed に戻す）。
  const STALE_RECORDING_MS = 6 * 3600 * 1000
  for (const r of listReservations(db)) {
    if (r.status !== 'recording') continue
    const end = stampToDate(r.to_time)
    if (end && now.getTime() - end.getTime() > STALE_RECORDING_MS) {
      updateReservationStatus(db, r.id, 'failed', now, INTERRUPTED)
      logger.warn(`録音中のまま放置された予約を回収 ${r.source}/${r.station_id}/${r.ft} → failed`)
    }
  }

  // podcast は download-run 専任のため除外。pending/failed を録音候補にする。
  // 'recording'（他プロセスが録音中）は除外するので二重録音しない。
  const available = stationFilter(db)
  const candidates = listReservations(db).filter(
    // 履歴から消した失敗は、試し直さない。聴けない地域の局は、予約を残して何もしない。
    (r) =>
      (r.status === 'pending' || (r.status === 'failed' && !r.hidden)) &&
      r.source !== 'podcast' &&
      available(r.source, r.station_id),
  )

  for (let res of candidates) {
    // radiko の失敗した回は、翌日の昼から 1 日 1 回、放送から 7 日まで試し直す。
    if (res.source === 'radiko' && res.status === 'failed') {
      const end = stampToDate(res.to_time)
      if (!end || now.getTime() - end.getTime() > FOLLOW_UP_LIMIT_MS) continue
      if (!isRetryDue(res.ft, res.failed_at ?? 0, now)) continue
      res = await followSchedule(db, res, verifyTime(res.ft), { fetch: params.fetchGuide, now })
    }
    const liveRecorded = res.source === 'radiko' && isRecorded(db, 'radiko', liveRecordKey(res))
    const decision = decideRecording(res, now, { hasFfmpeg, timefreeDays: RADIKO_TIMEFREE_DAYS, liveRecorded })
    if (decision === 'record-live') {
      // 放送中の radiko: バッチを長時間ふさがないよう、別プロセスでライブ録音を始める（確保は record-one 側）。
      if (await startLive(res.id)) result.live++
      else result.pending++
      continue
    }
    if (decision === 'skip-missed') {
      updateReservationStatus(db, res.id, 'skipped')
      result.skipped++
      logger.warn(`録音期限切れ ${res.source}/${res.station_id}/${res.ft}「${res.title}」→ skipped`)
      continue
    }
    if (decision !== 'record') {
      result.pending++
      if (decision === 'skip-no-tool') {
        logger.warn('ffmpeg(config.tools.ffmpeg_path)が未設定のため radiko 録音をスキップ')
      }
      continue
    }
    // 予約時刻起動(record-one)と競合しないよう原子的に確保。確保できなければ他が録音中。
    if (!claimReservation(db, res.id, now)) continue
    const outcome = await recordClaimedReservation(db, config, secrets, res, now)
    if (outcome === 'recorded') result.recorded++
    else if (outcome === 'live') result.live++
    else if (outcome === 'canceled') continue
    else result.failed++
  }

  return result
}

/**
 * いま放送中の pending 予約（radiko・NHK）の録音を、別プロセスですぐ始める。開始した件数を返す。
 * 予約を作った直後（キーワード登録・番組検索の予約・番組表更新）に呼ぶ。定期実行を待たずに途中から録り始める。
 * radiko はライブを録り、終了後の定期実行でタイムフリーも保存する。NHK はライブのみ。
 */
export async function startOnAirRecordings(
  db: DB,
  opts: { now?: Date; start?: (id: number) => Promise<boolean> } = {},
): Promise<number> {
  const now = opts.now ?? new Date()
  const start = opts.start ?? spawnRecordOne
  let started = 0
  const available = stationFilter(db)
  for (const r of listReservations(db)) {
    if (r.status !== 'pending' || !isOnAirReservation(r, now) || !available(r.source, r.station_id)) continue
    // radiko はライブ録音済みなら、終了後のタイムフリーまで何もしない。
    if (r.source === 'radiko' && isRecorded(db, 'radiko', liveRecordKey(r))) continue
    // 起動できなかった予約は数えない（pending のまま。次の定期実行で再び試す）。
    if (await start(r.id)) started++
  }
  return started
}
