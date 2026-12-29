'use client'

/** 都道府県のプルダウン。選ぶとそのまま、その都道府県の番組表を開く。 */
export function PrefectureSelect({
  prefectures,
  selected,
}: {
  prefectures: readonly { areaId: string; name: string }[]
  selected: string
}) {
  return (
    <form action="/guide" method="get" className="mt-5">
      <label>
        <span className="field-label">都道府県</span>
        <select
          key={selected}
          name="pref"
          defaultValue={selected}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
          className="input mt-1 block min-h-11 w-full max-w-xs"
        >
          <option value="" disabled>
            選んでください
          </option>
          {prefectures.map((p) => (
            <option key={p.areaId} value={p.areaId}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </form>
  )
}
