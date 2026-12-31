import { exportRegistrations } from '@/lib/preset'
import { getDb } from '@/lib/server-db'

export const dynamic = 'force-dynamic'

/** キーワード予約とポッドキャストの登録を、移行用のファイルとしてダウンロードする。 */
export function GET(): Response {
  return new Response(`${JSON.stringify(exportRegistrations(getDb()), null, 2)}\n`, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="hinaroku.json"',
      'Cache-Control': 'no-store',
    },
  })
}
