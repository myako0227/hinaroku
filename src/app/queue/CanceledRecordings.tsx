import { PendingButton } from '@/app/_components/PendingButton'
import type { ReservationRow } from '@/lib/db'
import { restoreRecordingAction } from './actions'

/** 録音中・録音待ちからキャンセルした radiko の予約。元の状態に戻せる。 */
export function CanceledRecordings({ rows }: { rows: readonly ReservationRow[] }) {
  return rows.map((r) => (
    <li key={`canceled-${r.id}`} className="flex items-start gap-2 py-3 text-sm">
      <span className="badge shrink-0 bg-black/5 text-muted">キャンセル</span>
      <span className="badge shrink-0 bg-black/5 text-muted">radiko</span>
      <span className="min-w-0 flex-1 break-words text-muted">{r.title}</span>
      <form action={restoreRecordingAction} className="shrink-0">
        <input type="hidden" name="id" value={r.id} />
        <PendingButton
          className="btn btn-ghost btn-xs"
          label={r.canceled_from === 'recording' ? '録音中に戻す' : '録音待ちに戻す'}
          pendingLabel="戻しています…"
        />
      </form>
    </li>
  ))
}
