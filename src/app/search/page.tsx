import { getAvailableStations } from '@/lib/station-availability'
import { PendingButton } from '@/app/_components/PendingButton'
import { refreshEpgAction } from './actions'
import { ReservationStatusProvider } from './ReservationStatuses'
import { reservationStatuses } from '@/lib/reservation-statuses'
import { getDb } from '@/lib/server-db'
import { loadConfig } from '@/lib/config'
import { logger } from '@/lib/logger'
import { fetchPastForSearch } from '@/lib/search-guide'
import { KeywordPreview, previewQuery, type PreviewParams } from './KeywordPreview'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

export default async function SearchPage({ searchParams }: { searchParams: Promise<PreviewParams> }) {
  const params = await searchParams
  const q = previewQuery(params)
  const db = getDb()
  if (q) {
    const stations = [params.station ?? []].flat().filter(Boolean)
    try {
      await fetchPastForSearch(db, loadConfig(), q, stations)
    } catch (error) {
      // 取得できなくても、保存済みの番組表で検索する。
      logger.warn('過去の番組表の取得に失敗', error instanceof Error ? error.message : String(error))
    }
  }
  const epgEmpty = !db.prepare("SELECT 1 FROM programs WHERE source = 'radiko' LIMIT 1").get()

  return (
    <main className="w-full max-w-3xl px-5 py-8">
      <h1 className="sr-only">番組を探す</h1>

      <div className="flex flex-wrap gap-2">
        <form action="/search" method="get" className="flex min-w-0 flex-1 gap-2">
          <input
            name="q"
            defaultValue={q}
            required
            aria-label="検索する言葉"
            placeholder="キャスト名・番組名・ゲスト名など"
            className="input min-w-0 flex-1"
          />
          <button type="submit" className="btn btn-primary">
            検索
          </button>
        </form>
        <form action={refreshEpgAction}>
          <PendingButton label="番組表取得" pendingLabel="取得中…" className="btn btn-ghost whitespace-nowrap" />
        </form>
      </div>

      <ReservationStatusProvider statuses={reservationStatuses(getDb())} stations={getAvailableStations(getDb())}>
        <KeywordPreview
          params={params}
          returnTo="search"
          emptyMessage={epgEmpty ? '番組表がまだ取得されていません。' : undefined}
        />
      </ReservationStatusProvider>
    </main>
  )
}
