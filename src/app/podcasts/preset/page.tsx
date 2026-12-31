import { SectionTabs } from '@/app/_components/SectionTabs'
import { PodcastPresetView } from '@/app/_preset/PodcastPresetView'
import { PresetResult } from '@/app/_preset/PresetResult'
import { listPodcasts } from '@/lib/db'
import { listBundledPresets } from '@/lib/preset'
import { getDb } from '@/lib/server-db'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

export default async function PodcastsPresetPage({ searchParams }: { searchParams: Promise<{ preset?: string }> }) {
  const { preset } = await searchParams

  return (
    <main className="w-full max-w-3xl px-5 py-10">
      <SectionTabs group="podcasts" current="/podcasts/preset" />
      <h1 className="page-title">プリセット</h1>
      <PresetResult kind="podcasts" result={preset} />
      <PodcastPresetView
        bundled={listBundledPresets('podcasts').map(({ id, preset }) => ({
          id,
          name: preset.name,
          items: preset.podcasts,
        }))}
        registered={listPodcasts(getDb()).map((p) => ({ url: p.url, name: p.name }))}
      />
    </main>
  )
}
