import { PendingButton } from '@/app/_components/PendingButton'
import { cancelRecordingAction } from './actions'
import type { ReservationRow } from '@/lib/db'
import { progressOf } from '@/lib/progress'
import { stampToDate } from '@/lib/record-run'

/** 録音中の radiko の予約。録音中欄の行として並べる。 */
export function ActiveRecordings({ rows, now }: { rows: readonly ReservationRow[]; now: Date }) {
  return rows.map((r) => {
    // 放送中は経過時間で、放送後の録音（タイムフリー）は取得した区切りの数で、進み具合を出す。
    const live = (stampToDate(r.to_time) ?? now) > now
    const progress = live ? progressOf(r, now) : null
    const percent = progress?.percent ?? (r.progress || null)
    return (
      <li key={`reservation-${r.id}`} className="py-3 text-sm">
        <div className="flex items-start gap-2">
          <span className="badge shrink-0 bg-black/5 text-muted">radiko</span>
          <span className="min-w-0 flex-1 font-medium break-words">{r.title}</span>
          <form action={cancelRecordingAction} className="shrink-0">
            <input type="hidden" name="id" value={r.id} />
            <PendingButton className="btn btn-ghost btn-xs" label="キャンセル" pendingLabel="キャンセル中…" />
          </form>
        </div>
        <div className="mt-2">
          <div className="flex justify-between text-[11px] text-muted tabular-nums">
            <span>{percent === null ? '録音中…' : `${percent}%`}</span>
            {progress ? <span>残り {progress.restMinutes} 分</span> : null}
          </div>
          <div className="progress-track mt-1">
            <div className="progress-bar" style={{ width: `${percent ?? 0}%` }} />
          </div>
        </div>
      </li>
    )
  })
}
