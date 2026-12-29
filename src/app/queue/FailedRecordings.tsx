import { retryRecordingAction } from '@/app/reservations/actions'
import type { ReservationRow } from '@/lib/db'
import { formatPeriod } from '@/lib/format'
import { canRestoreReservation } from '@/lib/record-run'

/** 録音に失敗した radiko の予約。失敗欄の行として並べる。 */
export function FailedRecordings({
  rows,
  available,
}: {
  rows: readonly ReservationRow[]
  available: (source: string, stationId: string) => boolean
}) {
  return rows.map((r) => (
    <li key={`reservation-${r.id}`} className="py-3 text-sm">
      <div className="flex items-start gap-2">
        <span className="badge shrink-0 bg-black/5 text-muted">radiko</span>
        <span className="min-w-0 flex-1 font-medium break-words">{r.title}</span>
        {/* 録音できる期限を過ぎた番組と、聴けない地域の局は、試し直せない。 */}
        {canRestoreReservation(r, new Date()) && available(r.source, r.station_id) ? (
          <form action={retryRecordingAction} className="shrink-0">
            <input type="hidden" name="id" value={r.id} />
            <button type="submit" className="btn btn-ghost btn-xs">
              再試行
            </button>
          </form>
        ) : null}
      </div>
      {r.failed_reason ? <p className="mt-1 text-xs break-words text-alert">{r.failed_reason}</p> : null}
      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-alert">
        <span>
          {formatPeriod(r.ft, r.to_time)}・{r.station_name || r.station_id}
        </span>
        {r.matched_field === 'manual' ? null : <span>キーワード「{r.matched_keyword}」</span>}
      </p>
    </li>
  ))
}
