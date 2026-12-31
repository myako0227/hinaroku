'use client'

import { useState } from 'react'
import { ConditionFields } from '@/app/_components/ConditionFields'
import { StationPicker } from '@/app/_components/StationPicker'
import type { StationRegion } from '@/epg/radiko'
import type { KeywordItem } from '@/lib/preset'
import { mergeStations } from '@/lib/station-selection'

/**
 * プリセットの 1 件のキーワードを編集する。入力のたびに画面の内容へ反映する。
 * プリセットのファイルは、「プリセットを作成・更新」をするまで変わらない。
 */
export function RuleEditor({
  item,
  catalog,
  isDuplicate,
  onChange,
}: {
  item: KeywordItem
  catalog: StationRegion[]
  isDuplicate: (keyword: string) => boolean
  onChange: (next: KeywordItem) => void
}) {
  // 入力欄の初期値は、開いたときの内容にする（入力のたびに作り直さない）。
  const [initial] = useState(item)
  const [problem, setProblem] = useState('')

  function apply(form: HTMLFormElement): void {
    const data = new FormData(form)
    const typed = String(data.get('keyword') ?? '').trim()
    // 使えないキーワードの間は、直前のキーワードのままにする。
    const nextProblem = !typed
      ? 'キーワードを入力してください。'
      : isDuplicate(typed)
        ? '同じキーワードがプリセットにあります。'
        : ''
    setProblem(nextProblem)
    const shown = catalog.flatMap((r) => r.stations.map((s) => s.id))
    onChange({
      keyword: nextProblem ? item.keyword : typed,
      enabled: data.get('enabled') === '1',
      preferKeyStation: data.get('preferKeyStation') === '1',
      days: data.getAll('day').map(Number),
      startTime: String(data.get('startTime') ?? ''),
      endTime: String(data.get('endTime') ?? ''),
      stations: mergeStations(initial.stations, shown, data.getAll('station').map(String)),
    })
  }

  return (
    <form onChange={(e) => apply(e.currentTarget)} onSubmit={(e) => e.preventDefault()} className="space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <label className="min-w-0 flex-1">
          <span className="field-label">キーワード　※スペースをつけるとAND指定、「, 」区切りでOR指定ができます</span>
          <input name="keyword" maxLength={5000} defaultValue={initial.keyword} className="input mt-1 w-full" />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" value="1" defaultChecked={initial.enabled} className="size-4" />
          有効
        </label>
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-alert">
          {problem}
        </p>
      ) : null}
      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer text-sm">
          対象局: {item.stations.length === 0 ? '全局' : `${item.stations.length}局`}
        </summary>
        <StationPicker regions={catalog} selected={initial.stations} />
      </details>
      <ConditionFields initial={initial} />
    </form>
  )
}
