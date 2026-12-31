import { DAY_OPTIONS } from './day-options'
import type { Keyword } from './types'

/** キーワードの一覧に出す条件の要約。 */
export function ruleSummary(k: Pick<Keyword, 'days' | 'startTime' | 'endTime' | 'stations'>): string {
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
