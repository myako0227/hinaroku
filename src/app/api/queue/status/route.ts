import { listActiveDownloads, listRecordedKeys } from '@/lib/db'
import { queuedKeys } from '@/lib/queue-dedupe'
import type { DownloadState } from '@/lib/queue-types'
import { getDb } from '@/lib/server-db'

export const dynamic = 'force-dynamic'

/** GET: 回ごとの「録音中」「録音済」の判定用。配信元へは取りに行かない。 */
export async function GET(): Promise<Response> {
  const db = getDb()
  const state: DownloadState = {
    queued: [...queuedKeys(listActiveDownloads(db))],
    podcast: [...listRecordedKeys(db, 'podcast')],
    'nhk-ondemand': [...listRecordedKeys(db, 'nhk-ondemand')],
  }
  return Response.json(state)
}
