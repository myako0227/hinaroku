import { RecordingBadge } from '@/app/_components/RecordingBadge'
import { PendingButton } from '@/app/_components/PendingButton'
import Link from 'next/link'
import type { AreaStation } from '@/epg/radiko'
import { cachedAreaStations, cachedDatePrograms } from '@/lib/radiko-cache'
import { listShownReservations } from '@/lib/reservation-statuses'
import { formatClock, formatDay } from '@/lib/format'
import { guideAction, guideDates, guideToday, PREFECTURES, type GuideAction } from '@/lib/guide'
import { logger } from '@/lib/logger'
import { stampToDate } from '@/lib/record-run'
import { getDb } from '@/lib/server-db'
import { currentRadikoPlan, savableDaysFor } from './plan'
import { cancelProgramReservationAction } from '@/app/reservations/actions'
import type { Program } from '@/lib/types'
import { DateSelect } from './DateSelect'
import { PrefectureSelect } from './PrefectureSelect'
import { reserveFromGuideAction } from './actions'

export const dynamic = 'force-dynamic'

/** radiko から取得する。失敗は null にして、画面に取得できなかったことを出す。 */
async function tryFetch<T>(label: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load()
  } catch (error) {
    logger.error(`${label}の取得に失敗`, error instanceof Error ? error.message : String(error))
    return null
  }
}

export default async function GuidePage({
  searchParams,
}: {
  searchParams: Promise<{ pref?: string; station?: string; date?: string }>
}) {
  const params = await searchParams
  const pref = PREFECTURES.find((p) => p.areaId === params.pref)
  const stations = pref ? await tryFetch('放送局の一覧', () => cachedAreaStations(pref.areaId)) : null
  // 都道府県を選んだ直後は、先頭の局の番組表を表示する。
  const station = stations?.find((s) => s.id === params.station) ?? stations?.[0]
  const plan = currentRadikoPlan(getDb())
  const pastDays = station ? await tryFetch('お住まいの地域の放送局', () => savableDaysFor(plan, station.id)) : null

  return (
    <main className="w-full max-w-4xl px-5 py-8">
      <h1 className="page-title">番組表から探す</h1>

      <PrefectureSelect prefectures={PREFECTURES} selected={pref?.areaId ?? ''} />

      {pref && stations === null ? (
        <p className="mt-5 text-sm text-alert">放送局の一覧を取得できませんでした。時間をおいて開き直してください。</p>
      ) : null}

      {pref && stations ? (
        <section className="mt-6">
          <h2 className="font-bold">放送局</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {stations.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/guide?pref=${pref.areaId}&station=${encodeURIComponent(s.id)}`}
                  aria-current={s.id === station?.id ? 'true' : undefined}
                  className={`chip ${s.id === station?.id ? 'chip-on' : ''}`}
                >
                  {s.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {pref && station && pastDays ? (
        pastDays.days === null ? (
          <p className="mt-6 text-sm text-alert">{station.name} は、今の契約プランでは録音できません。</p>
        ) : (
          <Timetable
            areaId={pref.areaId}
            station={station}
            savableDays={station.timefree ? pastDays.days : 0}
            date={params.date}
          />
        )
      ) : null}
    </main>
  )
}

async function Timetable({
  areaId,
  station,
  savableDays: pastDays,
  date,
}: {
  areaId: string
  station: AreaStation
  savableDays: number
  date?: string
}) {
  const db = getDb()
  const now = new Date()
  const dates = guideDates(now, pastDays)
  const today = guideToday(now)
  const selected = date && dates.includes(date) ? date : today
  const programs = await tryFetch('番組表', () => cachedDatePrograms(station.id, selected, areaId))
  const statusByKey = new Map(
    listShownReservations(db)
      .filter((r) => r.source === 'radiko' && r.station_id === station.id)
      .map((r) => [`${r.ft}|${r.title}`, r.status]),
  )
  const base = `/guide?pref=${areaId}&station=${encodeURIComponent(station.id)}`
  const index = dates.indexOf(selected)

  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold">
        {station.name} {formatDay(selected)}
      </h2>

      {/* 30 日分を並べると探しにくいので、前後の移動と一覧からの選択にする。 */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {index > 0 ? (
          <Link href={`${base}&date=${dates[index - 1]}`} className="chip">
            前日
          </Link>
        ) : null}
        <DateSelect
          areaId={areaId}
          stationId={station.id}
          selected={selected}
          dates={dates.map((d) => ({ value: d, label: `${formatDay(d)}${d === today ? ' 今日' : ''}` }))}
        />
        {index < dates.length - 1 ? (
          <Link href={`${base}&date=${dates[index + 1]}`} className="chip">
            翌日
          </Link>
        ) : null}
        {selected !== today ? (
          <Link href={base} className="chip">
            今日
          </Link>
        ) : null}
      </div>

      {programs === null ? (
        <p className="mt-4 text-sm text-alert">番組表を取得できませんでした。時間をおいて開き直してください。</p>
      ) : programs.length === 0 ? (
        <p className="mt-4 text-sm text-muted">この日の番組表はありません。</p>
      ) : (
        <ul className="card mt-4 divide-y divide-line px-4">
          {programs.map((p) => {
            const end = stampToDate(p.to)
            const action = end
              ? guideAction({
                  end,
                  now,
                  pastDays,
                  stationTimefree: station.timefree,
                  reservationStatus: statusByKey.get(`${p.ft}|${p.title}`),
                })
              : 'unavailable'
            return <ProgramRow key={p.ft} program={p} areaId={areaId} date={selected} action={action} />
          })}
        </ul>
      )}
    </section>
  )
}

function ProgramRow({
  program,
  areaId,
  date,
  action,
}: {
  program: Program
  areaId: string
  date: string
  action: GuideAction
}) {
  return (
    <li className="flex items-center gap-3 py-3">
      <p className="w-14 shrink-0 self-start">
        <span className="font-num text-lg font-semibold tabular-nums">{formatClock(program.ft)}</span>
        <span className="block text-xs text-muted tabular-nums">～{formatClock(program.to)}</span>
      </p>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{program.title || '(無題)'}</p>
        {program.performersText ? <p className="truncate text-xs text-muted">{program.performersText}</p> : null}
      </div>
      <div className="shrink-0">
        {action === 'save' || action === 'reserve' ? (
          <form action={reserveFromGuideAction}>
            <input type="hidden" name="areaId" value={areaId} />
            <input type="hidden" name="stationId" value={program.stationId} />
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="ft" value={program.ft} />
            <PendingButton
              className={`btn btn-xs ${action === 'save' ? 'btn-primary' : 'btn-ghost'}`}
              label={action === 'save' ? 'タイムフリー録音' : '予約'}
              pendingLabel={action === 'save' ? '開始中…' : '予約中…'}
            />
          </form>
        ) : action === 'reserved' || action === 'recording' ? (
          <form action={cancelProgramReservationAction} className="flex items-center gap-2">
            <input type="hidden" name="source" value="radiko" />
            <input type="hidden" name="stationId" value={program.stationId} />
            <input type="hidden" name="ft" value={program.ft} />
            <input type="hidden" name="title" value={program.title} />
            <RecordingBadge state={action === 'recording' ? 'recording' : 'reserved'} />
            <PendingButton className="btn btn-ghost btn-xs" label="キャンセル" pendingLabel="キャンセル中…" />
          </form>
        ) : action === 'saving' ? (
          <RecordingBadge state="recording" />
        ) : action === 'saved' ? (
          <RecordingBadge state="recorded" />
        ) : (
          <span className="text-xs text-muted">録音不可</span>
        )}
      </div>
    </li>
  )
}
