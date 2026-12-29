import Link from 'next/link'
import { channelNames, fetchOndemandPrograms, fetchOndemandSeries, type OndemandSeries } from '@/epg/nhk-ondemand'
import { listActiveDownloads, listRecordedKeys } from '@/lib/db'
import { logger } from '@/lib/logger'
import { queuedKeys } from '@/lib/queue-dedupe'
import { getDb } from '@/lib/server-db'
import { OndemandEpisodeSelector, type OndemandEpisodeItem } from './OndemandEpisodeSelector'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

// NHK の ID（英数字）だけを URL から受け付ける。
const ID_RE = /^[A-Za-z0-9]+$/

function pick(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : (v ?? '')).trim()
}

export default async function NhkOndemandPage({
  searchParams,
}: {
  searchParams: Promise<{ series?: string | string[]; corner?: string | string[] }>
}) {
  const sp = await searchParams
  const seriesId = pick(sp.series)
  const cornerId = pick(sp.corner)
  const selected = ID_RE.test(seriesId) && ID_RE.test(cornerId) ? { siteId: seriesId, cornerSiteId: cornerId } : null

  const db = getDb()

  if (selected) {
    const recorded = listRecordedKeys(db, 'nhk-ondemand')
    const queued = queuedKeys(listActiveDownloads(db))
    let series: OndemandSeries | null = null
    let error = ''
    try {
      series = await fetchOndemandSeries(selected)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    const episodes: OndemandEpisodeItem[] = (series?.episodes ?? []).map((ep) => ({
      id: ep.id,
      title: ep.title,
      subTitle: ep.subTitle,
      onairDate: ep.onairDate,
      closedAt: ep.closedAt,
      streamUrl: ep.streamUrl,
      broadcastAt: ep.broadcastAt,
      downloaded: recorded.has(ep.id),
      queued: queued.has(`nhk-ondemand|${ep.id}`),
    }))

    return (
      <main className="w-full max-w-3xl px-5 py-10">
        <Link href="/nhk-ondemand" className="text-sm text-muted hover:text-ink">
          ← 番組一覧
        </Link>
        <h1 className="page-title mt-3">{series?.title || '番組'}</h1>

        {error ? <p className="card mt-6 p-4 text-sm text-alert">{error}</p> : null}

        {series ? (
          episodes.length === 0 ? (
            <div className="empty-state mt-6">
              <p>録音できる回がありません。</p>
            </div>
          ) : (
            <div className="mt-6">
              <OndemandEpisodeSelector items={episodes} seriesTitle={series.title} stationName={series.stationName} />
            </div>
          )
        ) : null}
      </main>
    )
  }

  const programs = await fetchOndemandPrograms().catch((e: unknown) => {
    logger.error(
      'らじる聴き逃しの番組一覧の取得に失敗',
      e instanceof Error ? `${e.message} ${String(e.cause ?? '')}` : String(e),
    )
    return null
  })

  return (
    <main className="w-full max-w-3xl px-5 py-10">
      <h1 className="page-title">らじる★らじる 聴き逃し</h1>

      {programs === null ? (
        <p className="card mt-6 p-4 text-sm text-alert">
          番組一覧を取得できませんでした。時間をおいて再読み込みしてください。
        </p>
      ) : programs.length === 0 ? (
        <div className="empty-state mt-6">
          <p>聴き逃し番組がありません。</p>
        </div>
      ) : (
        <ul className="card mt-6 divide-y divide-line px-4">
          {programs.map((p) => (
            <li key={`${p.seriesSiteId}_${p.cornerSiteId}`} className="py-3 text-sm">
              <Link
                href={`/nhk-ondemand?series=${encodeURIComponent(p.seriesSiteId)}&corner=${encodeURIComponent(p.cornerSiteId)}`}
                className="font-medium hover:text-accent"
              >
                {p.title}
              </Link>
              <div className="mt-1 text-xs text-muted">
                {channelNames(p.radioBroadcast)} ・ {p.onairDate}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
