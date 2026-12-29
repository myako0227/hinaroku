import { getAvailableStations } from '@/lib/station-availability'
import Link from 'next/link'
import { ReservationStatusProvider } from '@/app/search/ReservationStatuses'
import { reservationStatuses } from '@/lib/reservation-statuses'
import { getDb } from '@/lib/server-db'
import { searchAgainAction } from '@/app/search/actions'
import { KeywordPreview, previewQuery, type PreviewParams } from '@/app/search/KeywordPreview'
import { PendingButton } from '@/app/_components/PendingButton'
import { StationPicker } from '@/app/_components/StationPicker'
import { getStationCatalog } from '@/lib/station-catalog'
import { StationStepLink } from './StationStepLink'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

const STEPS = [
  { id: 'station', label: '放送局', title: '対象の放送局を選ぶ' },
  { id: 'keyword', label: 'キーワード', title: 'キーワードを登録する' },
] as const

const STATION_FORM_ID = 'setup-station'

const stepClass = (current: boolean): string =>
  `block rounded-lg px-3 py-3 text-sm ${current ? 'bg-accent font-bold text-white' : 'hover:bg-black/5'}`

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<PreviewParams & { step?: string; notice?: string }>
}) {
  const params = await searchParams
  const index = Math.max(
    0,
    STEPS.findIndex((s) => s.id === params.step),
  )
  const step = STEPS[index]
  const stations = [params.station ?? []].flat()
  const stationQuery = stations.map((s) => `&station=${encodeURIComponent(s)}`).join('')
  // 手順を行き来しても、入力したキーワードは引き継ぐ。
  const keyword = previewQuery(params)
  const keywordQuery = keyword ? `&q=${encodeURIComponent(keyword)}` : ''

  return (
    <main className="w-full max-w-4xl px-5 py-8">
      <div className="grid items-start gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
        <ol className="flex gap-1 overflow-x-auto whitespace-nowrap md:flex-col">
          {STEPS.map((s, i) => (
            <li key={s.id}>
              {step.id === 'keyword' && s.id === 'station' ? (
                <StationStepLink key={s.id} stations={stations} className={stepClass(false)}>
                  {i + 1}. {s.label}
                </StationStepLink>
              ) : step.id === 'station' && s.id === 'keyword' ? (
                // 「次へ」と同じように、チェックした放送局を持って進む。
                <button type="submit" form={STATION_FORM_ID} className={`w-full text-left ${stepClass(false)}`}>
                  {i + 1}. {s.label}
                </button>
              ) : (
                <Link
                  href={`/setup?step=${s.id}${stationQuery}${keywordQuery}`}
                  aria-current={s.id === step.id ? 'step' : undefined}
                  className={stepClass(s.id === step.id)}
                >
                  {i + 1}. {s.label}
                </Link>
              )}
            </li>
          ))}
        </ol>

        <section className="min-w-0">
          <h1 className="page-title">{step.title}</h1>
          {step.id === 'station' ? <StationStep selected={stations} keyword={keyword} /> : null}
          {step.id === 'keyword' ? <KeywordStep params={params} stations={stations} /> : null}
        </section>
      </div>
    </main>
  )
}

async function StationStep({ selected, keyword }: { selected: string[]; keyword: string }) {
  const catalog = await getStationCatalog()
  return (
    <form id={STATION_FORM_ID} action="/setup" method="get" className="card mt-5 p-5">
      <input type="hidden" name="step" value="keyword" />
      {keyword ? <input type="hidden" name="q" value={keyword} /> : null}
      <p className="text-xs text-muted">※未設定の場合はすべて対象になります</p>
      <StationPicker regions={catalog} selected={selected} />
      <button type="submit" className="btn btn-primary mt-5">
        次へ
      </button>
    </form>
  )
}

function KeywordStep({
  params,
  stations,
}: {
  params: PreviewParams & { notice?: string }
  stations: readonly string[]
}) {
  return (
    <>
      <form action={searchAgainAction} className="mt-5 flex gap-2">
        <input type="hidden" name="returnTo" value="setup" />
        {stations.map((station) => (
          <input key={station} type="hidden" name="station" value={station} />
        ))}
        <input
          id="setup-keyword"
          name="keyword"
          required
          defaultValue={previewQuery(params)}
          aria-label="キーワード"
          placeholder="キャスト名・番組名・ゲスト名など"
          className="input min-w-0 flex-1"
        />
        <PendingButton label="番組を検索" pendingLabel="検索中…" className="btn btn-primary whitespace-nowrap" />
      </form>
      {params.notice === 'fetch-failed' ? (
        <p className="mt-3 text-sm text-alert">一部の放送局の番組表を取得できませんでした。</p>
      ) : null}
      {/* 検索する前から戻れるようにする。検索した後は「キーワードを登録」の横に出る。 */}
      {previewQuery(params) ? null : (
        <div className="mt-4">
          <StationStepLink stations={stations} />
        </div>
      )}
      <ReservationStatusProvider statuses={reservationStatuses(getDb())} stations={getAvailableStations(getDb())}>
        <KeywordPreview params={params} returnTo="setup" />
      </ReservationStatusProvider>
    </>
  )
}
