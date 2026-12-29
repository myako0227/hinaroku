import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Config, Secrets } from './config'
import {
  getOutputDir,
  listReservations,
  markFailedAt,
  markRecorded,
  markVerified,
  OUTPUT_SUBDIRS,
  reservationRecordKey,
  updateReservationTimes,
  type DB,
} from './db'
import {
  findScheduledProgram,
  FOLLOW_UP_LIMIT_MS,
  isRetryDue,
  refreshStationDay,
  verifyTime,
  type FetchDay,
} from './guide-refresh'
import { logger } from './logger'
import { RadikoTimefreeUnavailableError, recordRadikoTimefree } from './radiko'
import { radikoOutputTarget, recordedKeyword, stampToDate, usesAreaFree } from './record-run'

/** 同じ名前のファイルがあれば、古いファイルを残して「 (1)」から番号を付ける。 */
export function numberedName(dir: string, name: string, exists: (path: string) => boolean = existsSync): string {
  let candidate = name
  for (let n = 1; exists(join(dir, `${candidate}.m4a`)); n++) candidate = `${name} (${n})`
  return candidate
}

/**
 * 保存した radiko の予約を翌日の番組表と照合し、放送時刻が違っていれば保存し直す。保存し直した件数を返す。
 * 失敗した分は、1 日 1 回試し直す。
 */
export async function verifySavedRecordings(params: {
  db: DB
  config: Config
  secrets: Secrets
  now?: Date
  fetch?: FetchDay
  record?: typeof recordRadikoTimefree
}): Promise<number> {
  const { db, config, secrets } = params
  const now = params.now ?? new Date()
  const record = params.record ?? recordRadikoTimefree
  let resaved = 0
  for (const r of listReservations(db)) {
    if (r.source !== 'radiko' || r.status !== 'recorded' || r.verified) continue
    const end = stampToDate(r.to_time)
    if (!end) continue
    const notBefore = verifyTime(r.ft)
    if (now < notBefore || now.getTime() - end.getTime() > FOLLOW_UP_LIMIT_MS) continue
    // 失敗した照合・録音し直しは、1 日 1 回だけ試す。
    if (!isRetryDue(r.ft, r.failed_at ?? 0, now)) continue
    if (!(await refreshStationDay(db, r, notBefore, { fetch: params.fetch, now }))) {
      markFailedAt(db, r.id, now)
      continue
    }
    const program = findScheduledProgram(db, r)
    if (!program || (program.ft === r.ft && program.to === r.to_time)) {
      if (!program) logger.warn(`照合できる番組がありません radiko/${r.station_id}/${r.ft}「${r.title}」`)
      markVerified(db, r.id)
      continue
    }
    const target = radikoOutputTarget(getOutputDir(db, config.output_dir, OUTPUT_SUBDIRS.radiko), {
      ...r,
      ft: program.ft,
    })
    try {
      const filePath = await record({
        stationId: r.station_id,
        ft: program.ft,
        to: program.to,
        outputDir: target.outputDir,
        fileName: numberedName(target.outputDir, target.fileName),
        ffmpegPath: config.tools.ffmpeg_path,
        mail: secrets.radiko.mail || undefined,
        password: secrets.radiko.password || undefined,
        areaFree: usesAreaFree(db, secrets),
      })
      markRecorded(db, {
        source: 'radiko',
        key: `${reservationRecordKey(r)}|fix|${program.ft}-${program.to}`,
        stationId: r.station_id,
        stationName: r.station_name,
        broadcastAt: program.ft,
        keyword: recordedKeyword(r),
        title: r.title,
        filePath,
      })
      updateReservationTimes(db, r.id, program.ft, program.to)
      markVerified(db, r.id)
      resaved++
      logger.info(`放送時刻が違ったため保存し直し radiko/${r.station_id}/${program.ft}「${r.title}」`)
    } catch (error) {
      if (error instanceof RadikoTimefreeUnavailableError) markVerified(db, r.id)
      else markFailedAt(db, r.id, now)
      logger.error(
        `保存し直しに失敗 radiko/${r.station_id}/${program.ft}「${r.title}」`,
        error instanceof Error ? error.message : String(error),
      )
    }
  }
  return resaved
}
