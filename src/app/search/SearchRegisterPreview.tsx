'use client'

import { RecordingBadge } from '@/app/_components/RecordingBadge'
import { PendingButton } from '@/app/_components/PendingButton'
import { useState, type MouseEvent } from 'react'
import { ConditionFields, type Conditions } from '@/app/_components/ConditionFields'
import { StationStepLink } from '@/app/setup/StationStepLink'
import type { StationRegion } from '@/epg/radiko'
import { formatClock, formatDay } from '@/lib/format'
import { keywordAllowsSchedule } from '@/lib/matcher'
import {
  filterProgramStations,
  type ProgramStationChoice,
  type ProgramWeekStationChoice,
} from '@/lib/program-station-policy'
import type { MatchField, Program } from '@/lib/types'
import { PagedList } from './PagedList'
import { useAvailableStations, useReservationStatuses } from './ReservationStatuses'
import { cancelSearchRowAction, registerKeywordAction, reserveOneAction } from './actions'

// 番組検索の「登録カード＋プレビュー」。曜日・時刻範囲を登録前に選べるようにし、
// 選択に応じてプレビュー（実際に予約される番組）を即時フィルタする。純関数 keywordAllowsSchedule を再利用。

export interface SearchHit {
  program: Program
  field: MatchField
  snippet: string
}

/** キーワードの入力欄に今ある語を、送るフォームに写す（検索し直す前に直した語で登録する）。 */
function copyTypedKeyword(e: MouseEvent<HTMLButtonElement>): void {
  const typed = document.querySelector<HTMLInputElement>('#setup-keyword')?.value.trim()
  const hidden = e.currentTarget.form?.elements.namedItem('keyword')
  if (typed && hidden instanceof HTMLInputElement) hidden.value = typed
}

function endStampOf(p: Program): string {
  return p.to && /^\d{14}$/.test(p.to) ? p.to : p.ft
}

function reservedKey(source: string, stationId: string, ft: string, title: string): string {
  return `${source}|${stationId}|${ft}|${title}`
}

function ProgramRow({ hit, ended, status: saved, q }: { hit: SearchHit; ended: boolean; status?: string; q: string }) {
  // 予約・取り消しのあとは、一覧を描き直さず、この行の状態だけを差し替える。
  const [changed, setChanged] = useState<string>()
  const status = changed ?? saved
  const reserve = async (formData: FormData) => setChanged(await reserveOneAction(formData))
  const cancel = async (formData: FormData) => setChanged(await cancelSearchRowAction(formData))
  const p = hit.program
  const isRadiko = p.source === 'radiko'
  const stations = useAvailableStations()
  const unavailable = isRadiko && stations !== null && !stations.includes(p.stationId)
  const personality = p.performersText || p.performers.join('、')
  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0 break-words">
        <div className="text-sm font-medium">{p.title || '(無題)'}</div>
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
          <span className="tabular-nums">
            {formatDay(p.ft)} {formatClock(p.ft)}
            {p.to ? `–${formatClock(p.to)}` : ''}
          </span>
          <span className="text-muted">{p.stationName || p.stationId}</span>
        </div>
        {personality ? <div className="mt-1 whitespace-pre-line text-xs text-muted">{personality}</div> : null}
      </div>
      <div className="shrink-0">
        {status === 'recorded' ? (
          <RecordingBadge state="recorded" />
        ) : unavailable ? (
          <span className="text-xs text-muted">録音不可</span>
        ) : status === 'pending' || status === 'recording' ? (
          ended ? (
            <RecordingBadge state="recording" />
          ) : (
            <form action={cancel} className="flex items-center gap-2">
              <input type="hidden" name="source" value={p.source} />
              <input type="hidden" name="stationId" value={p.stationId} />
              <input type="hidden" name="ft" value={p.ft} />
              <input type="hidden" name="title" value={p.title} />
              <RecordingBadge state={status === 'recording' ? 'recording' : 'reserved'} />
              <PendingButton className="btn btn-ghost btn-xs" label="キャンセル" pendingLabel="キャンセル中…" />
            </form>
          )
        ) : ended ? (
          isRadiko ? (
            <form action={reserve}>
              <input type="hidden" name="source" value={p.source} />
              <input type="hidden" name="stationId" value={p.stationId} />
              <input type="hidden" name="ft" value={p.ft} />
              <input type="hidden" name="areaId" value={p.areaId} />
              <input type="hidden" name="q" value={q} />
              <PendingButton className="btn btn-primary btn-xs" label="タイムフリー録音" pendingLabel="開始中…" />
            </form>
          ) : null
        ) : (
          <form action={reserve}>
            <input type="hidden" name="source" value={p.source} />
            <input type="hidden" name="stationId" value={p.stationId} />
            <input type="hidden" name="ft" value={p.ft} />
            <input type="hidden" name="areaId" value={p.areaId} />
            <input type="hidden" name="q" value={q} />
            <PendingButton className="btn btn-ghost btn-xs" label="1回だけ予約" pendingLabel="予約中…" />
          </form>
        )}
      </div>
    </li>
  )
}

/** 番組の一覧。番組の検索結果と、登録したキーワードの画面で同じ形にする。 */
export function ProgramSection({
  title,
  hits,
  ended,
  q,
  emptyMessage = '該当する番組はありません。',
}: {
  title: string
  hits: readonly SearchHit[]
  ended: boolean
  q: string
  emptyMessage?: string
}) {
  const statuses = useReservationStatuses()
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">
        {title} <span className="text-sm text-muted">{hits.length}件</span>
      </h2>
      {hits.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{emptyMessage}</p>
      ) : (
        <PagedList
          key={q}
          items={hits}
          renderItem={(h) => (
            <ProgramRow
              key={`${h.program.stationId}:${h.program.ft}`}
              hit={h}
              ended={ended}
              status={statuses[reservedKey(h.program.source, h.program.stationId, h.program.ft, h.program.title)]}
              q={q}
            />
          )}
        />
      )}
    </section>
  )
}

interface Props {
  returnTo: 'search' | 'setup'
  /** 番組検索で結果が 0 件のときの文言 */
  emptyMessage?: string
  q: string
  stations: readonly string[]
  initialDays: number[]
  initialStartTime: string
  initialEndTime: string
  initialPreferKeyStation: boolean
  keyStationIds: readonly string[]
  fixedStations: readonly ProgramStationChoice[]
  frozenWeeks: readonly ProgramWeekStationChoice[]
  hits: readonly SearchHit[]
  /** 予約済み判定用のキー集合（reservedKey 形式の配列） */
  reservedKeys: readonly string[]
  /** 現在時刻 YYYYMMDDHHMMSS（過去/未来判定） */
  now: string
  catalog: readonly StationRegion[]
  nhkServices: readonly string[]
}

export function SearchRegisterPreview({
  returnTo,
  emptyMessage = '該当する番組はありません。',
  q,
  hits,
  now,
  stations,
  initialDays,
  initialStartTime,
  initialEndTime,
  initialPreferKeyStation,
  keyStationIds,
  fixedStations,
  frozenWeeks,
}: Props) {
  const [conditions, setConditions] = useState<Conditions>({
    days: initialDays,
    startTime: initialStartTime,
    endTime: initialEndTime,
    preferKeyStation: initialPreferKeyStation,
  })
  const { preferKeyStation } = conditions

  // いまの曜日・時刻条件で実際に予約される番組だけをプレビューする（登録時と同じ純関数で判定）。
  const scheduled = hits.filter((h) => keywordAllowsSchedule({ ...conditions, days: [...conditions.days] }, h.program))
  const filtered = preferKeyStation
    ? filterProgramStations(scheduled, fixedStations, keyStationIds, frozenWeeks)
    : scheduled
  const past = filtered
    .filter((h) => endStampOf(h.program) <= now)
    .sort((a, b) => b.program.ft.localeCompare(a.program.ft))
  const upcoming = filtered
    .filter((h) => endStampOf(h.program) > now)
    .sort((a, b) => a.program.ft.localeCompare(b.program.ft))

  return (
    <>
      {returnTo === 'setup' ? (
        <section className="card mt-6 p-4">
          <form action={registerKeywordAction}>
            <input type="hidden" name="keyword" value={q} />
            <input type="hidden" name="returnTo" value={returnTo} />

            {/* 対象局は1つ目の手順で選んだもの */}
            {stations.map((station) => (
              <input key={station} type="hidden" name="station" value={station} />
            ))}

            <ConditionFields
              initial={conditions}
              onChange={(patch) => setConditions((now) => ({ ...now, ...patch(now) }))}
            />

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <PendingButton
                label="キーワードを登録"
                pendingLabel="登録中…"
                className="btn btn-primary"
                onClick={copyTypedKeyword}
              />
              <StationStepLink stations={stations} />
            </div>
          </form>
        </section>
      ) : null}

      {hits.length === 0 ? <p className="mt-6 text-sm text-muted">{emptyMessage}</p> : null}

      {hits.length > 0 ? (
        <>
          <ProgramSection title="放送予定" hits={upcoming} ended={false} q={q} />
          <ProgramSection title="放送済" hits={past} ended={true} q={q} />
        </>
      ) : null}
    </>
  )
}
