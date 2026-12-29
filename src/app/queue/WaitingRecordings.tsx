import { PendingButton } from '@/app/_components/PendingButton'
import type { ReservationRow } from '@/lib/db'
import { cancelRecordingAction } from './actions'

/** 放送は終わり、録音の順番を待っている radiko の予約。録音中欄の行として、録音中の下に並べる。 */
export function WaitingRecordings({ rows }: { rows: readonly ReservationRow[] }) {
  return rows.map((r) => (
    <li key={`waiting-${r.id}`} className="flex items-start gap-2 py-3 text-sm">
      <span className="badge shrink-0 bg-amber-500/15 text-amber-700">録音待ち</span>
      <span className="badge shrink-0 bg-black/5 text-muted">radiko</span>
      <span className="min-w-0 flex-1 font-medium break-words">{r.title}</span>
      <form action={cancelRecordingAction} className="shrink-0">
        <input type="hidden" name="id" value={r.id} />
        <PendingButton className="btn btn-ghost btn-xs" label="キャンセル" pendingLabel="キャンセル中…" />
      </form>
    </li>
  ))
}
