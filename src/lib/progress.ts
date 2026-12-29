import { stampToDate } from './record-run'

/** 録音中の番組の、放送時間に対する進み具合（%）と残り分数。時刻が読めなければ null。 */
export function progressOf(
  r: { ft: string; to_time: string },
  now: Date,
): { percent: number; restMinutes: number } | null {
  const start = stampToDate(r.ft)
  const end = stampToDate(r.to_time)
  if (!start || !end || end <= start) return null
  const ratio = (now.getTime() - start.getTime()) / (end.getTime() - start.getTime())
  return {
    percent: Math.round(Math.min(1, Math.max(0, ratio)) * 100),
    restMinutes: Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 60_000)),
  }
}
