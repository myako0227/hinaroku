import { getAvailableStations } from '@/lib/station-availability'
import Link from 'next/link'
import { reorderKeywordsAction, saveRuleAction } from '@/app/casts/actions'
import { SortableList } from '@/app/_components/SortableList'
import { ConditionFields } from '@/app/_components/ConditionFields'
import { StationPicker } from '@/app/_components/StationPicker'
import { ReservationStatusProvider } from '@/app/search/ReservationStatuses'
import { ProgramSection } from '@/app/search/SearchRegisterPreview'
import { DAY_OPTIONS } from '@/lib/day-options'
import { listKeywords } from '@/lib/db'
import { DeleteRules } from './DeleteRules'
import { SaveRule } from './SaveRule'
import { keywordPrograms } from '@/lib/keyword-programs'
import { reservationStatuses } from '@/lib/reservation-statuses'
import { getDb } from '@/lib/server-db'
import { getStationCatalog } from '@/lib/station-catalog'
import type { Keyword } from '@/lib/types'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

/** 一覧に出す条件の要約。 */
function ruleSummary(k: Keyword): string {
  const days =
    k.days.length === 0
      ? '毎日'
      : DAY_OPTIONS.filter((o) => k.days.includes(o.v))
          .map((o) => o.label)
          .join('')
  const time = k.startTime || k.endTime ? `${k.startTime || '00:00'}–${k.endTime || '24:00'}` : '全時間帯'
  const stations = k.stations.length === 0 ? '全局' : `${k.stations.length}局`
  return `${days}・${time}・${stations}`
}

export default async function RulesPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams
  const db = getDb()
  const keywords = listKeywords(db)
  const selected = keywords.find((k) => k.id === Number(id)) ?? keywords[0]
  const catalog = await getStationCatalog()
  // 保存済みの番組表から出す。
  const programs = selected ? keywordPrograms(db, selected) : { upcoming: [], past: [] }

  return (
    <main className="w-full max-w-5xl px-5 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">キーワード予約</h1>
        <Link href="/setup?step=station" className="btn btn-primary">
          キーワードを追加
        </Link>
      </div>

      {!selected ? (
        <div className="empty-state mt-6">
          <p>まだキーワードがありません。</p>
        </div>
      ) : (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <section aria-label="キーワード一覧" className="min-w-0">
            <SortableList
              className="space-y-2"
              itemClassName="flex items-start gap-1"
              handleClassName="mt-4"
              onReorder={reorderKeywordsAction}
              items={keywords.map((k) => ({
                id: k.id,
                content: (
                  <>
                    <input
                      type="checkbox"
                      name="ruleId"
                      value={k.id}
                      aria-label={`${k.keyword}を削除対象にする`}
                      className="mt-4 size-4 shrink-0"
                    />
                    <Link
                      href={`/rules?id=${k.id}`}
                      aria-current={k.id === selected.id ? 'true' : undefined}
                      className={`block min-w-0 flex-1 rounded-xl border-2 bg-surface px-4 py-3 ${k.id === selected.id ? 'border-accent' : 'border-line'}`}
                    >
                      <span className={`flex font-bold ${k.enabled ? '' : 'text-muted'}`}>
                        <span className="truncate" title={k.keyword}>
                          {k.keyword}
                        </span>
                        {k.enabled ? null : <span className="shrink-0">（停止中）</span>}
                      </span>
                      <span className="block text-xs text-muted">{ruleSummary(k)}</span>
                    </Link>
                  </>
                ),
              }))}
            />
            <DeleteRules />
          </section>

          <section className="card p-6">
            <form key={selected.id} action={saveRuleAction} className="space-y-5">
              <input type="hidden" name="id" value={selected.id} />
              <div className="flex flex-wrap items-end gap-4">
                <label className="min-w-0 flex-1">
                  <span className="field-label">
                    キーワード　※スペースをつけるとAND指定、「, 」区切りでOR指定ができます
                  </span>
                  <input name="keyword" required defaultValue={selected.keyword} className="input mt-1 w-full" />
                </label>
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="enabled"
                    value="1"
                    defaultChecked={selected.enabled}
                    className="size-4"
                  />
                  有効
                </label>
              </div>

              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm">
                  対象局: {selected.stations.length === 0 ? '全局' : `${selected.stations.length}局`}
                </summary>
                <StationPicker regions={catalog} selected={selected.stations} />
              </details>

              <ConditionFields
                initial={{
                  days: selected.days,
                  startTime: selected.startTime,
                  endTime: selected.endTime,
                  preferKeyStation: selected.preferKeyStation,
                }}
              />

              <SaveRule wasEnabled={selected.enabled} />
            </form>

            <ReservationStatusProvider statuses={reservationStatuses(db)} stations={getAvailableStations(db)}>
              <div key={selected.id} className="mt-7 border-t border-line">
                <ProgramSection
                  title="録音予定の番組"
                  hits={programs.upcoming}
                  ended={false}
                  q={selected.keyword}
                  emptyMessage="録音予定の番組はありません。"
                />
                <ProgramSection title="放送済" hits={programs.past} ended={true} q={selected.keyword} />
              </div>
            </ReservationStatusProvider>
          </section>
        </div>
      )}
    </main>
  )
}
