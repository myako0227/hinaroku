import { enqueueDownload, getPodcast, listActiveDownloads, listDownloadQueue } from '@/lib/db'
import { queuedKeys, withoutQueued } from '@/lib/queue-dedupe'
import { ensureDownloadWorker } from '@/lib/download-worker'
import { isDownloadKind, type QueueItemView } from '@/lib/queue-types'
import { queueHeading } from '@/lib/queue-view'
import { getDb } from '@/lib/server-db'

export const dynamic = 'force-dynamic'

// ダウンロードキューの一覧取得（GET・/queue がポーリング）と追加（POST・各ページのフォームから）。
// どちらもワーカーの起動を保証する（instrumentation が主経路だが、念のための遅延起動を兼ねる）。

/** GET: キュー一覧（新しい順・最大300件）。payload は実行専用のため返さない。 */
export async function GET(): Promise<Response> {
  ensureDownloadWorker()
  const db = getDb()
  const items: QueueItemView[] = listDownloadQueue(db, 300).map((r) => ({
    id: r.id,
    kind: r.kind,
    ...queueHeading(r, (id) => getPodcast(db, id)?.name ?? ''),
    status: r.status,
    done: r.done,
    total: r.total,
    message: r.message,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }))
  return Response.json({ items })
}

/** POST: {items:[{kind,label,payload}]} を一括でキューに追加する。 */
export async function POST(req: Request): Promise<Response> {
  let body: { items?: unknown }
  try {
    body = (await req.json()) as { items?: unknown }
  } catch {
    return Response.json({ ok: false, message: 'リクエスト形式が不正です（JSON を期待）。' }, { status: 400 })
  }
  const rawItems = Array.isArray(body.items) ? body.items : []
  if (rawItems.length === 0) {
    return Response.json({ ok: false, message: '追加する項目がありません。' }, { status: 400 })
  }
  const db = getDb()
  let added = 0
  // 待機中・実行中と同じものは重ねて追加しない。
  const queued = queuedKeys(listActiveDownloads(db))
  for (const raw of rawItems) {
    const item = raw as { kind?: unknown; label?: unknown; payload?: unknown }
    if (!isDownloadKind(item.kind)) {
      return Response.json({ ok: false, message: `不明な録音の種類です: ${String(item.kind)}` }, { status: 400 })
    }
    const next = withoutQueued(
      { kind: item.kind, label: typeof item.label === 'string' ? item.label : '', payload: item.payload },
      queued,
    )
    if (!next) continue
    try {
      enqueueDownload(db, next.kind, next.label, next.payload)
    } catch (e) {
      // payload 過大などの検証エラー。途中まで追加した分は有効のまま件数と理由を返す。
      return Response.json({ ok: false, added, message: e instanceof Error ? e.message : String(e) }, { status: 400 })
    }
    queuedKeys([next]).forEach((k) => queued.add(k))
    added++
  }
  ensureDownloadWorker()
  return Response.json({ ok: true, added })
}
