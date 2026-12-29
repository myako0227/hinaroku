import { stationFilter } from '@/lib/station-availability'
import Link from 'next/link'
import { CopyRecordings } from '@/app/_components/CopyRecordings'
import { PendingButton } from '@/app/_components/PendingButton'
import { cancelReservationAction, restoreReservationAction } from '@/app/reservations/actions'
import { isSetupCompleted } from '@/lib/initial-state'
import { getPodcast, listDownloadQueue, listRecordedPrograms, listReservations, type ReservationRow } from '@/lib/db'
import { formatBroadcast, formatPeriod, formatSavedAt } from '@/lib/format'
import { progressOf } from '@/lib/progress'
import { queueHeading } from '@/lib/queue-view'
import { DOWNLOAD_KIND_LABELS } from '@/lib/queue-types'
import { stampToDate } from '@/lib/record-run'
import { getDb } from '@/lib/server-db'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

// どちらの一覧も同じ高さ（最近の録音の 6 件分）でスクロールする。次の予約は 2 行、最近の録音は最大 4 行。
const SCROLL_LIST = 'mt-2 max-h-[36rem] overflow-y-auto'
const ROW = 'flex gap-4 overflow-hidden border-t border-line py-3'
const UPCOMING_ROW = `${ROW} h-16`
const RECENT_ROW = `${ROW} h-24 justify-between`
/** 最近の録音に並べる上限。 */
const RECENT_LIMIT = 50

/** 並べ替え用の日時（YYYYMMDDHHMMSS・JST）。録音やキューの日時は UTC で記録している。 */
function jstStamp(utc: string): string {
  const saved = new Date(`${utc.replace(' ', 'T')}Z`)
  if (Number.isNaN(saved.getTime())) return ''
  return new Date(saved.getTime() + 9 * 3_600_000).toISOString().replace(/\D/g, '').slice(0, 14)
}

function reservationMeta(r: ReservationRow): string {
  const by = r.matched_field === 'manual' ? '手動予約' : `キーワード「${r.matched_keyword}」`
  return `${r.station_name || r.station_id}・${by}`
}

export default function HomePage() {
  const db = getDb()
  const now = new Date()
  const reservations = listReservations(db)
  const available = stationFilter(db)
  const recording = reservations.filter((r) => r.status === 'recording')
  const upcoming = reservations
    // キャンセルした予約も、放送が終わるまでは残して、予約し直せるようにする。
    .filter((r) => r.status === 'pending' || (r.status === 'canceled' && !r.hidden))
    .filter((r) => (stampToDate(r.to_time)?.getTime() ?? 0) > now.getTime())
    .filter((r) => available(r.source, r.station_id))
    .sort((a, b) => a.ft.localeCompare(b.ft))
  // ポッドキャストとらじる聴き逃しの失敗は、ダウンロードの記録にある。
  const failedDownloads = listDownloadQueue(db, 300)
    .filter((r) => r.status === 'error')
    .map((r) => ({ ...r, ...queueHeading(r, (id) => getPodcast(db, id)?.name ?? '') }))
  // 録音できたものと失敗したものを分けず、日時の新しい順に並べる（radiko の失敗は放送日時）。
  const recent = [
    ...reservations
      .filter((r) => r.status === 'failed' && !r.hidden)
      .map((r) => ({ at: r.ft, failed: r, download: null, saved: null })),
    ...failedDownloads.map((r) => ({ at: jstStamp(r.updated_at), failed: null, download: r, saved: null })),
    ...listRecordedPrograms(db).map((r) => ({ at: jstStamp(r.recorded_at), failed: null, download: null, saved: r })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, RECENT_LIMIT)

  return (
    <main className="w-full max-w-4xl px-5 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">ホーム</h1>
        {isSetupCompleted(db) ? null : (
          <Link href="/start" className="btn btn-primary">
            初期設定
          </Link>
        )}
      </div>

      {recording.map((r) => {
        // 放送後の録音は、残り時間も割合も出せない。
        const progress = (stampToDate(r.to_time) ?? now) > now ? progressOf(r, now) : null
        return (
          <section key={r.id} className="card mt-5 flex items-center gap-6 p-6">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-bold text-alert">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-alert" />
                録音中
              </p>
              <h2 className="mt-1 text-2xl font-bold">{r.title}</h2>
              <p className="mt-1 text-sm text-muted">
                {formatPeriod(r.ft, r.to_time)}・{reservationMeta(r)}
              </p>
              {progress ? (
                <div className="progress-track mt-3">
                  <div className="progress-bar" style={{ width: `${progress.percent}%` }} />
                </div>
              ) : null}
            </div>
            {/* 放送中のライブ録音は取り消せる。 */}
            {r.source === 'radiko' && (stampToDate(r.to_time) ?? now) > now ? (
              <form action={cancelReservationAction} className="shrink-0">
                <input type="hidden" name="id" value={r.id} />
                <button type="submit" className="btn btn-ghost btn-xs">
                  キャンセル
                </button>
              </form>
            ) : null}
            {progress ? (
              <p className="shrink-0 text-right">
                <span className="font-num text-5xl font-semibold tabular-nums">{progress.restMinutes}</span>
                <span className="text-lg">分</span>
                <span className="block text-xs text-muted">終了まで</span>
              </p>
            ) : null}
          </section>
        )
      })}

      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <section>
          <h2 className="font-bold">次の予約</h2>
          {upcoming.length === 0 ? (
            <div className="empty-state mt-3">
              <p>録音待ちの予約はありません。</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Link href="/guide" className="btn btn-ghost btn-xs">
                  番組表から予約する
                </Link>
                <Link href="/rules" className="btn btn-ghost btn-xs">
                  キーワード予約
                </Link>
              </div>
            </div>
          ) : (
            <ul className={`${SCROLL_LIST} pr-3`} tabIndex={0} aria-label="次の予約">
              {upcoming.map((r) => (
                <li key={r.id} className={`${UPCOMING_ROW} items-center`}>
                  <p className="min-w-0 flex-1">
                    <span className={`block truncate font-medium ${r.status === 'canceled' ? 'text-muted' : ''}`}>
                      {r.title}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {formatPeriod(r.ft, r.to_time)}・{reservationMeta(r)}
                    </span>
                  </p>
                  {r.status === 'canceled' ? (
                    <form action={restoreReservationAction} className="flex shrink-0 items-center gap-2">
                      <input type="hidden" name="id" value={r.id} />
                      <span className="badge bg-black/5 text-muted">キャンセル</span>
                      <PendingButton
                        className="btn btn-ghost btn-xs"
                        label="予約中に戻す"
                        pendingLabel="戻しています…"
                      />
                    </form>
                  ) : (
                    <form action={cancelReservationAction} className="shrink-0">
                      <input type="hidden" name="id" value={r.id} />
                      <PendingButton className="btn btn-ghost btn-xs" label="キャンセル" pendingLabel="キャンセル中…" />
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          {recent.length === 0 ? (
            <>
              <h2 className="font-bold">最近の録音</h2>
              <div className="empty-state mt-3">
                <p>まだ録音はありません。</p>
              </div>
            </>
          ) : (
            <CopyRecordings formId="copy-recent" heading={<h2 className="font-bold">最近の録音</h2>}>
              <ul className={SCROLL_LIST} tabIndex={0} aria-label="最近の録音">
                {recent.map(({ failed, download, saved }) =>
                  download ? (
                    <li key={`download-${download.id}`} className={RECENT_ROW}>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{download.label}</p>
                        <p className="truncate text-xs text-muted">
                          {DOWNLOAD_KIND_LABELS[download.kind]}
                          {download.show ? `・${download.show}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-alert">録音失敗</span>
                    </li>
                  ) : failed ? (
                    <li key={`failed-${failed.id}`} className={RECENT_ROW}>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{failed.title}</p>
                        <p className="truncate text-xs text-muted">
                          {formatBroadcast(failed.ft)}・{failed.station_name || failed.station_id}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-alert">録音失敗</span>
                    </li>
                  ) : saved ? (
                    <li key={saved.id} className={RECENT_ROW}>
                      {/* 行のどこを押しても選べる。 */}
                      <label className="flex min-w-0 flex-1 cursor-pointer justify-between gap-4">
                        <span className="min-w-0 flex-1">
                          {/* チェックボックスは、番組名と同じ行の先頭に置く。 */}
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              name="id"
                              value={saved.id}
                              form="copy-recent"
                              className="shrink-0 accent-accent"
                            />
                            <span className="truncate font-medium">{saved.title}</span>
                          </span>
                          {saved.broadcast_at ? (
                            <span className="block truncate text-xs text-muted">
                              {formatBroadcast(saved.broadcast_at)}・
                              {saved.source === 'podcast' ? saved.station_name : saved.station_name || saved.station_id}
                            </span>
                          ) : null}
                          {saved.performers ? (
                            <span className="block truncate text-xs text-muted">{saved.performers}</span>
                          ) : null}
                          <span className="block truncate text-xs text-muted">
                            録音日時 {formatSavedAt(saved.recorded_at)}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-muted">録音済み</span>
                      </label>
                    </li>
                  ) : null,
                )}
              </ul>
            </CopyRecordings>
          )}
        </section>
      </div>
    </main>
  )
}
