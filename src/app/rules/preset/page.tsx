import { SectionTabs } from '@/app/_components/SectionTabs'
import { RulePresetView } from '@/app/_preset/RulePresetView'
import { PresetResult } from '@/app/_preset/PresetResult'
import { listKeywords } from '@/lib/db'
import { listBundledPresets } from '@/lib/preset'
import { getDb } from '@/lib/server-db'
import { getStationCatalog } from '@/lib/station-catalog'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

export default async function RulesPresetPage({ searchParams }: { searchParams: Promise<{ preset?: string }> }) {
  const { preset } = await searchParams

  return (
    <main className="w-full max-w-5xl px-5 py-8">
      <SectionTabs group="rules" current="/rules/preset" />
      <h1 className="page-title">プリセット</h1>
      <PresetResult kind="rules" result={preset} />
      <RulePresetView
        bundled={listBundledPresets('rules').map(({ id, preset }) => ({
          id,
          name: preset.name,
          items: preset.keywords,
        }))}
        registered={listKeywords(getDb()).map((k) => k.keyword)}
        catalog={await getStationCatalog()}
      />
    </main>
  )
}
