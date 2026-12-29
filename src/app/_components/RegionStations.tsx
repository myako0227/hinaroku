'use client'

import { useEffect, useRef } from 'react'

/** 1地域ぶんの放送局チェック。地域名の隣の「全選択」で、その地域をまとめて選ぶ・外す。 */
export function RegionStations({
  regionName,
  stations,
  selected,
  name,
}: {
  regionName: string
  stations: readonly { id: string; name: string }[]
  selected: readonly string[]
  name: string
}) {
  const root = useRef<HTMLDetailsElement>(null)
  const all = useRef<HTMLInputElement>(null)
  const sel = new Set(selected)

  const stationBoxes = (): HTMLInputElement[] => [
    ...(root.current?.querySelectorAll<HTMLInputElement>('input[data-station]') ?? []),
  ]

  // 地域のチェックは、全局なら入り、一部だけなら中間の表示にする。
  const syncAll = (): void => {
    if (!all.current) return
    const boxes = stationBoxes()
    const count = boxes.filter((b) => b.checked).length
    all.current.checked = count > 0 && count === boxes.length
    all.current.indeterminate = count > 0 && count < boxes.length
  }

  useEffect(syncAll)

  return (
    <details ref={root} className="rounded-lg bg-bg p-2" open={stations.some((s) => sel.has(s.id))}>
      <summary className="cursor-pointer text-xs text-muted">
        {regionName}（{stations.length}）
        <label className="ml-3 inline-flex cursor-pointer items-center gap-1 align-middle">
          全選択
          <input
            ref={all}
            type="checkbox"
            onChange={(e) => {
              for (const box of stationBoxes()) box.checked = e.currentTarget.checked
            }}
            className="accent-accent"
          />
        </label>
      </summary>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5 text-xs">
        {stations.map((s) => (
          <label key={s.id} className="inline-flex items-center gap-1" title={s.id}>
            <input
              type="checkbox"
              data-station
              name={name}
              value={s.id}
              defaultChecked={sel.has(s.id)}
              onChange={syncAll}
              className="accent-accent"
            />
            <span>{s.name}</span>
          </label>
        ))}
      </div>
    </details>
  )
}
