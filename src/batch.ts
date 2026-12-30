import { syncStationLimit } from './lib/listenable'
import { loadConfig, loadSecrets, sealPlainPassword } from './lib/config'
import { listPrograms, openDb } from './lib/db'
import { refreshEpg } from './lib/epg-run'
import { syncReservationTimes } from './lib/guide-refresh'
import { loadDotenv } from './lib/env'
import { logger } from './lib/logger'
import { reserveMatches } from './lib/match-run'
import { formatRecordingSummary, notify } from './lib/notify'
import { recordDueReservations } from './lib/record-run'
import { ensureQueueWorker } from './lib/queue-spawn'
import { scheduleReservationTasks } from './lib/scheduler'
import { verifySavedRecordings } from './lib/verify-saved'

// バッチ処理エントリポイント（Windows タスクスケジューラから `npx tsx src/batch.ts` で起動）。
// 流れ: 番組表取得(局ごとに 24 時間おき)→保存済みEPGをキーワード照合→予約→録音(毎回)。
//   ・前回の取得から 24 時間未満の局は飛ばす（`--force-epg` で強制再取得）。
//   ・録音は毎回のバッチ実行で判定・実行する（radiko=放送後はタイムフリー、放送中はライブ）。
// ※ ポッドキャストはキーワード照合の対象外。UI（/podcasts）で番組を選んで手動DLする。

async function main(): Promise<void> {
  loadDotenv() // process.env を読む前に .env / .env.local を反映
  sealPlainPassword()
  const config = loadConfig()
  const db = openDb()
  const force = process.argv.includes('--force-epg')
  logger.info('batch start', {
    areaFree: config.radiko.area_free,
    forceEpg: force,
  })

  // 聴き逃し・ポッドキャストの録音待ちが中断していれば、再開する。
  await ensureQueueWorker(db)

  await syncStationLimit(db)

  // 1) 番組表取得（programs テーブルへ保存）。
  const epg = await refreshEpg(db, config, { force })
  logger.info('epg refreshed', epg)

  // 2) 保存済み番組表を有効キーワードで照合し、一致した番組を予約に登録する。
  const match = reserveMatches(db, listPrograms(db))
  logger.info('matching done', match)
  syncReservationTimes(db)

  // 2.5) 予約の単発タスクを登録する（radiko は終了の 2 分後に保存。idempotent）。
  const scheduled = await scheduleReservationTasks(db)
  if (scheduled > 0) logger.info('reservation tasks scheduled', { scheduled })

  // 3) 予約のうち録音期に達したものを録音する。
  const secrets = loadSecrets()
  const recording = await recordDueReservations({ db, config, secrets })
  logger.info('recording done', recording)

  // 4) 前日までに録音した番組を番組表と照合し、放送時刻が違えば録音し直す。
  const resaved = await verifySavedRecordings({ db, config, secrets })
  if (resaved > 0) logger.info('re-saved after schedule change', { resaved })

  // 通知(任意)。毎回の実行で鳴らすとうるさいので、録音の成功・失敗があった時だけ送る。
  if (recording.recorded > 0 || recording.failed > 0) {
    await notify(formatRecordingSummary(recording), {
      topic: config.notify.ntfy_topic,
      title: 'ひな録',
      priority: recording.failed > 0 ? 4 : 3,
      tags: recording.failed > 0 ? ['warning'] : ['white_check_mark'],
    })
  }

  db.close()
}

main().catch(async (error: unknown) => {
  logger.error('batch fatal', error instanceof Error ? (error.stack ?? error.message) : String(error))
  // 致命的失敗は通知したいが、config 読込前に落ちた場合は topic を取れないので env をフォールバックにする。
  const topic = process.env.HINAROKU_NTFY_TOPIC ?? ''
  // 外部(ntfy)には詳細を出さない。error.message は config/secrets のフィールドパスを含み得るため、
  // 詳細は上の logger.error（ローカルログ）に留め、通知は汎用文言にする。
  await notify('バッチが異常終了しました（詳細はローカルログを参照）', {
    topic,
    title: 'ひな録 ERROR',
    priority: 5,
    tags: ['rotating_light'],
  })
  process.exitCode = 1
})
