'use client'

/** 日付のプルダウン。選ぶとそのまま、その日の番組表を開く。 */
export function DateSelect({
  areaId,
  stationId,
  dates,
  selected,
}: {
  areaId: string
  stationId: string
  dates: readonly { value: string; label: string }[]
  selected: string
}) {
  return (
    <form action="/guide" method="get">
      <input type="hidden" name="pref" value={areaId} />
      <input type="hidden" name="station" value={stationId} />
      <select
        key={selected}
        name="date"
        aria-label="日付"
        defaultValue={selected}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="input min-h-11"
      >
        {dates.map((d) => (
          <option key={d.value} value={d.value}>
            {d.label}
          </option>
        ))}
      </select>
    </form>
  )
}
