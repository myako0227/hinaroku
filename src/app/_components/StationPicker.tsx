import { RegionStations } from './RegionStations'
import type { StationRegion } from '@/epg/radiko'

interface StationPickerProps {
  /** エリア別の放送局カタログ（radiko） */
  regions: readonly StationRegion[]
  /** 選択済みの station_id 集合 */
  selected: readonly string[]
  /** チェックボックスの name 属性（FormData のキー） */
  name?: string
}

/**
 * 放送局をエリア別にまとめて表示するチェックボックス群（サーバコンポーネント）。
 * 放送局が多いのでエリアごとに折りたたみ（<details>）で表示し、選択済みの局があるエリアは開いておく。
 * 未選択（1つもチェックしない）＝全局対象、という既存のキーワード仕様に合わせる。
 */
export function StationPicker({ regions, selected, name = 'station' }: StationPickerProps) {
  return (
    <div className="mt-2 space-y-1.5">
      {regions.map((r) => (
        <RegionStations
          key={r.regionId || r.regionName}
          regionName={r.regionName}
          stations={r.stations}
          selected={selected}
          name={name}
        />
      ))}
      {regions.length === 0 ? (
        <p className="text-xs text-muted">
          放送局一覧を取得できませんでした（radiko 接続を確認）。未選択のまま登録すると全局対象になります。
        </p>
      ) : null}
    </div>
  )
}
