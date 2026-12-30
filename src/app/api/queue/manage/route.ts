import {
  cancelPendingDownload,
  clearCanceledDownloads,
  clearCompletedDownloads,
  clearFailedDownloads,
  hideCanceledRecordings,
  hideFailedReservations,
  hideRecordedHistory,
  requestCancelDownload,
  restoreDownload,
  retryAllFailedDownloads,
  retryDownload,
} from '@/lib/db'
import { ensureQueueWorker } from '@/lib/queue-spawn'
import { getDb } from '@/lib/server-db'

export const dynamic = 'force-dynamic'

// キュー項目の操作: 再試行（error→pending）・全再試行・取消（canceled にする／running は中断）・戻す・完了・失敗・キャンセルの掃除。

interface ManageBody {
  action?: string
  id?: number
}

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as ManageBody
  const action = String(body.action ?? '')
  const id = Number(body.id)
  const db = getDb()

  const response = handle(db, action, id)
  // 再試行や戻した項目があれば、録音を始める。
  await ensureQueueWorker(db)
  return response
}

function handle(db: ReturnType<typeof getDb>, action: string, id: number): Response {
  switch (action) {
    case 'retry': {
      if (!Number.isFinite(id)) return Response.json({ ok: false, message: 'id が不正です。' }, { status: 400 })
      return Response.json({ ok: true, changed: retryDownload(db, id) })
    }
    case 'retryAll':
      return Response.json({ ok: true, changed: retryAllFailedDownloads(db) })
    case 'cancel': {
      if (!Number.isFinite(id)) return Response.json({ ok: false, message: 'id が不正です。' }, { status: 400 })
      // 待機中なら canceled にする。実行中なら録音しているプロセスに中断を頼む（結果は canceled になる）。
      const removed = cancelPendingDownload(db, id)
      if (removed > 0) return Response.json({ ok: true, canceled: 'pending' })
      const aborted = requestCancelDownload(db, id) > 0
      return Response.json({ ok: true, canceled: aborted ? 'running' : 'none' })
    }
    case 'restore': {
      if (!Number.isFinite(id)) return Response.json({ ok: false, message: 'id が不正です。' }, { status: 400 })
      return Response.json({ ok: true, changed: restoreDownload(db, id) })
    }
    case 'clearCanceled':
      return Response.json({ ok: true, changed: clearCanceledDownloads(db) + hideCanceledRecordings(db) })
    case 'clearCompleted':
      return Response.json({ ok: true, changed: clearCompletedDownloads(db) + hideRecordedHistory(db) })
    case 'clearFailed':
      return Response.json({ ok: true, changed: clearFailedDownloads(db) + hideFailedReservations(db) })
    default:
      return Response.json({ ok: false, message: `不明な操作です: ${action}` }, { status: 400 })
  }
}
