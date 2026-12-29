import { stationFilter } from '@/lib/station-availability'
import { RecordingBadge } from '@/app/_components/RecordingBadge'
import { PendingButton } from '@/app/_components/PendingButton'
import Link from 'next/link'
import { SectionTabs } from '@/app/_components/SectionTabs'
import { listReservations, type ReservationRow } from '@/lib/db'
import { formatPeriod, upcomingDates } from '@/lib/format'
import { canRestoreReservation, isUpcomingReservation } from '@/lib/record-run'
import { getDb } from '@/lib/server-db'
import { cancelReservationAction, deleteCanceledAction, restoreReservationAction } from './actions'

export const dynamic = 'force-dynamic'

function matchedLabel(r: ReservationRow): string {
  return r.matched_field === 'manual' ? '手動予約' : `キーワード「${r.matched_keyword}」`
}

function UpcomingLine({ r }: { r: ReservationRow }) {
  return (
    <li className="flex items-center justify-between gap-3 py-3 text-sm">
      <div className="min-w-0 break-words">
        <div className="font-medium">{r.title}</div>
        <div className="mt-1 text-xs text-muted">
          <span className="text-ink">{formatPeriod(r.ft, r.to_time)}</span>・{r.station_name || r.station_id}・
          {matchedLabel(r)}
        </div>
      </div>
      {r.status === 'canceled' ? (
        <form action={restoreReservationAction} className="flex shrink-0 items-center gap-2">
          <input type="hidden" name="id" value={r.id} />
          <span className="text-xs text-muted">キャンセル</span>
          {/* タイムフリーの期限を過ぎた番組は戻せない。 */}
          {canRestoreReservation(r, new Date()) ? (
            <PendingButton className="btn btn-ghost btn-xs" label="予約中に戻す" pendingLabel="戻しています…" />
          ) : null}
        </form>
      ) : (
        <form action={cancelReservationAction} className="flex shrink-0 items-center gap-2">
          <input type="hidden" name="id" value={r.id} />
          {r.status === 'recording' ? <RecordingBadge state="recording" /> : null}
          <PendingButton className="btn btn-ghost btn-xs" label="キャンセル" pendingLabel="キャンセル中…" />
        </form>
      )}
    </li>
  )
}

export default async function ReservationsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { date } = await searchParams
  const reservations = listReservations(getDb())
  const available = stationFilter(getDb())
  const dates = upcomingDates(new Date())
  const selected = dates.find((d) => d === date)
  // 次回予約（放送予定順）。ft は YYYYMMDDHHMMSS 文字列で辞書順=時系列。
  const upcoming = reservations
    // 取り消した予約も同じ位置に残す。消すのは「キャンセル履歴を削除」だけ。
    // 今の契約プランで聴けない地域の予約は出さない。
    .filter((r) => isUpcomingReservation(r, new Date()) && available(r.source, r.station_id))
    .filter((r) => !selected || r.ft.startsWith(selected))
    .sort((a, b) => a.ft.localeCompare(b.ft))

  return (
    <main className="w-full max-w-3xl px-5 py-10">
      <SectionTabs group="records" current="/reservations" />
      <h1 className="sr-only">予約</h1>

      <section className="mt-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">次回予約（放送予定順）</h2>
          {reservations.some((r) => r.status === 'canceled' && !r.hidden) ? (
            <form action={deleteCanceledAction}>
              <button type="submit" className="btn btn-ghost btn-xs">
                キャンセル履歴を削除
              </button>
            </form>
          ) : null}
        </div>
        <nav aria-label="日付で絞り込む" className="mt-3 flex flex-wrap gap-2">
          {dates.map((d) => (
            <Link
              key={d}
              // 選んでいる日付をもう一度押すと、絞り込みを外す。
              href={d === selected ? '/reservations' : `/reservations?date=${d}`}
              aria-current={d === selected ? 'true' : undefined}
              className={`chip tabular-nums ${d === selected ? 'chip-on' : ''}`}
            >
              {d.slice(4, 6)}/{d.slice(6, 8)}
            </Link>
          ))}
        </nav>
        {upcoming.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            {selected ? 'この日の予約はありません。' : '録音待ちの予約はありません。'}
          </p>
        ) : (
          <ul className="card mt-4 divide-y divide-line px-4">
            {upcoming.map((r) => (
              <UpcomingLine key={r.id} r={r} />
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
