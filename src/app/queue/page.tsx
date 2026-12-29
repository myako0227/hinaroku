import { stationFilter } from '@/lib/station-availability'
import { SectionTabs } from '@/app/_components/SectionTabs'
import { listRecordedPrograms, listReservations } from '@/lib/db'
import { canRestoreReservation, isWaitingForRecording } from '@/lib/record-run'
import { getDb } from '@/lib/server-db'
import { ActiveRecordings } from './ActiveRecordings'
import { CanceledRecordings } from './CanceledRecordings'
import { FailedRecordings } from './FailedRecordings'
import { QueuePanel } from './QueuePanel'
import { RecordedHistory } from './RecordedHistory'
import { WaitingRecordings } from './WaitingRecordings'

export const dynamic = 'force-dynamic'

// ダウンロードキューの一覧（全ページ共通）。実行はサーバの常駐ワーカーが行うため、
// 各ページで追加したあとは、このタブを見ていなくても・別ページへ移動しても処理が進む。
// サーバを再起動しても未処理（待機/実行中）の項目は残り、自動で再開される。
export default function QueuePage() {
  const db = getDb()
  const recorded = listRecordedPrograms(db)
  const radiko = listReservations(db).filter((r) => r.source === 'radiko')
  const failures = radiko.filter((r) => r.status === 'failed' && !r.hidden)
  const recording = radiko.filter((r) => r.status === 'recording')
  const now = new Date()
  const available = stationFilter(db)
  const canceled = radiko.filter(
    (r) => r.status === 'canceled' && r.canceled_from && !r.hidden && canRestoreReservation(r, now),
  )
  const waiting = radiko
    .filter((r) => isWaitingForRecording(r, now) && available(r.source, r.station_id))
    .sort((a, b) => a.ft.localeCompare(b.ft))
  return (
    <main className="w-full max-w-3xl px-5 py-10">
      <SectionTabs group="records" current="/queue" />
      <h1 className="sr-only">録音履歴</h1>
      <QueuePanel
        history={<RecordedHistory rows={recorded} />}
        failures={<FailedRecordings rows={failures} available={available} />}
        failureCount={failures.length}
        recordings={
          <>
            <ActiveRecordings rows={recording} now={now} />
            <WaitingRecordings rows={waiting} />
            <CanceledRecordings rows={canceled} />
          </>
        }
        recordingCount={recording.length}
        waitingCount={waiting.length}
        canceledCount={canceled.length}
      />
    </main>
  )
}
