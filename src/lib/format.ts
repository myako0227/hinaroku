// 画面表示用の日時整形（番組表の時刻は YYYYMMDDHHMMSS の JST 文字列）。

const STAMP_RE = /^\d{12,14}$/
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** YYYYMMDDHHMM(SS) → "HH:MM"。不正なら '-'。 */
export function formatClock(stamp: string): string {
  return STAMP_RE.test(stamp) ? `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}` : '-'
}

/** YYYYMMDD… → "M/D(曜)"。不正ならそのまま返す。 */
export function formatDay(stamp: string): string {
  if (!/^\d{8}/.test(stamp)) return stamp
  const y = Number(stamp.slice(0, 4))
  const m = Number(stamp.slice(4, 6))
  const d = Number(stamp.slice(6, 8))
  return `${m}/${d}(${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`
}

/** 放送日時の stamp → "M/D(曜) HH:MM"（今年でなければ年を付ける）。それ以外の文字列はそのまま。 */
export function formatBroadcast(stamp: string, now: Date = new Date()): string {
  if (!STAMP_RE.test(stamp)) return stamp
  const year = stamp.slice(0, 4)
  const prefix = year === String(now.getFullYear()) ? '' : `${year}/`
  return `${prefix}${formatDay(stamp)} ${formatClock(stamp)}`
}

/** 放送の開始〜終了 → "M/D(曜) HH:MM–HH:MM"。終了が無ければ開始だけ。 */
export function formatPeriod(from: string, to: string, now: Date = new Date()): string {
  return STAMP_RE.test(to) ? `${formatBroadcast(from, now)}–${formatClock(to)}` : formatBroadcast(from, now)
}

/** DB の保存日時（UTC の "YYYY-MM-DD HH:MM:SS"）→ 日本時間の "M/D(曜) HH:MM"。 */
export function formatSavedAt(value: string, now: Date = new Date()): string {
  const saved = new Date(`${value.replace(' ', 'T')}Z`)
  if (Number.isNaN(saved.getTime())) return value || '-'
  const jst = new Date(saved.getTime() + 9 * 3_600_000).toISOString().replace(/\D/g, '').slice(0, 12)
  return formatBroadcast(jst, now)
}

/** 今日から 1 週間分の日付（YYYYMMDD）。 */
export function upcomingDates(now: Date): string[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    const two = (n: number): string => String(n).padStart(2, '0')
    return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`
  })
}
