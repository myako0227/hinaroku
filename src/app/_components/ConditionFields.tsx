'use client'

import { DAY_OPTIONS } from '@/lib/day-options'

export interface Conditions {
  days: readonly number[]
  startTime: string
  endTime: string
  preferKeyStation: boolean
}

/** 曜日・時間帯・重複録音の条件欄。キーワードの登録と変更で同じ形にする。 */
export function ConditionFields({
  initial,
  onChange,
}: {
  initial: Conditions
  /** 入力のたびに、変わった項目を知らせる（登録前の番組の絞り込み用） */
  onChange?: (patch: (now: Conditions) => Partial<Conditions>) => void
}) {
  return (
    <div>
      <p className="text-sm font-medium">特定の曜日、時間帯を予約対象とする場合のみ設定</p>
      <p className="mt-1 text-xs text-muted">※未設定の場合はすべて対象になります</p>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="text-muted">曜日:</span>
        {DAY_OPTIONS.map((o) => (
          <label key={o.v} className="inline-flex items-center gap-1">
            <input
              type="checkbox"
              name="day"
              value={o.v}
              defaultChecked={initial.days.includes(o.v)}
              onChange={(e) => {
                const on = e.target.checked
                onChange?.((now) => ({ days: on ? [...now.days, o.v] : now.days.filter((d) => d !== o.v) }))
              }}
              className="accent-accent"
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">時間帯:</span>
        <input
          type="time"
          name="startTime"
          aria-label="開始"
          defaultValue={initial.startTime}
          onChange={(e) => {
            const startTime = e.target.value
            onChange?.(() => ({ startTime }))
          }}
          className="input py-1"
        />
        <span className="text-muted">〜</span>
        <input
          type="time"
          name="endTime"
          aria-label="終了"
          defaultValue={initial.endTime}
          onChange={(e) => {
            const endTime = e.target.value
            onChange?.(() => ({ endTime }))
          }}
          className="input py-1"
        />
      </div>

      <label className="mt-3 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="preferKeyStation"
          value="1"
          defaultChecked={initial.preferKeyStation}
          onChange={(e) => {
            const preferKeyStation = e.target.checked
            onChange?.(() => ({ preferKeyStation }))
          }}
          className="accent-accent"
        />
        同一番組を重複して録音しない
      </label>
      <p className="mt-1 text-xs text-muted">※複数放送局で放送されている同じ番組名のものはキー局の番組のみ録音する</p>
    </div>
  )
}
