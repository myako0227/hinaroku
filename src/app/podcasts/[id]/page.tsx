import { existsSync } from 'node:fs'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPodcast, listActiveDownloads, listRecordedFiles, programKey } from '@/lib/db'
import { formatBroadcast } from '@/lib/format'
import { queuedKeys } from '@/lib/queue-dedupe'
import { getDb } from '@/lib/server-db'
import { fetchEpisodes, feedFromRow } from '@/lib/podcasts'
import { EpisodeSelector, type EpisodeItem } from './EpisodeSelector'

export const dynamic = 'force-dynamic'

export default async function PodcastDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const db = getDb()
  const row = getPodcast(db, Number(id))
  if (!row) notFound()

  let error: string | null = null
  let items: EpisodeItem[] = []
  try {
    const episodes = await fetchEpisodes(feedFromRow(row))
    const recordedFiles = listRecordedFiles(db, 'podcast')
    const queued = queuedKeys(listActiveDownloads(db))
    items = episodes.map((ep) => {
      // 選択キーは programKey（GUID優先→url→局:開始）。GUID を持たない RSS で programId が空だと
      // 選択が全空-GUID回に一致してしまうため、DL 側フィルタ・dedup と同じ programKey で突き合わせる。
      const key = programKey(ep)
      const recordedPath = recordedFiles.get(key)
      const downloaded = recordedPath !== undefined
      // 「DL済」だが実ファイルが消えている回は再DL可能にする（ラベルは「DL済」を残しつつチェック可に）。
      const fileMissing = downloaded && !(recordedPath && existsSync(recordedPath))
      return {
        guid: key,
        title: ep.title,
        ft: ep.ft ? formatBroadcast(ep.ft) : '-',
        durationSec: ep.durationSec,
        hasAudio: Boolean(ep.url),
        downloaded,
        fileMissing,
        queued: queued.has(`podcast|${row.id}|${key}`),
      }
    })
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }

  return (
    <main className="w-full max-w-3xl px-5 py-10">
      <Link href="/podcasts" className="text-sm text-muted transition-colors hover:text-accent">
        ← ポッドキャスト一覧
      </Link>
      <h1 className="page-title mt-2">{row.name || row.url}</h1>
      <p className="mt-1 truncate text-xs text-muted">{row.url}</p>

      {error ? (
        <p className="mt-6 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-alert">
          エピソード取得に失敗しました: {error}
        </p>
      ) : items.length === 0 ? (
        <p className="card mt-6 p-8 text-center text-sm text-muted">エピソードが見つかりませんでした。</p>
      ) : (
        <EpisodeSelector podcastId={row.id} items={items} />
      )}
    </main>
  )
}
