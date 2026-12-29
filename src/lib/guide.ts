// 「番組表から探す」画面の純粋な定義と判定（DB・ネットワークに依存しない）。

/** 都道府県。並び順が radiko のエリア ID（JP01〜JP47）に対応する。 */
export const PREFECTURES: readonly { areaId: string; name: string }[] = [
  '北海道',
  '青森',
  '岩手',
  '宮城',
  '秋田',
  '山形',
  '福島',
  '茨城',
  '栃木',
  '群馬',
  '埼玉',
  '千葉',
  '東京',
  '神奈川',
  '新潟',
  '富山',
  '石川',
  '福井',
  '山梨',
  '長野',
  '岐阜',
  '静岡',
  '愛知',
  '三重',
  '滋賀',
  '京都',
  '大阪',
  '兵庫',
  '奈良',
  '和歌山',
  '鳥取',
  '島根',
  '岡山',
  '広島',
  '山口',
  '徳島',
  '香川',
  '愛媛',
  '高知',
  '福岡',
  '佐賀',
  '長崎',
  '熊本',
  '大分',
  '宮崎',
  '鹿児島',
  '沖縄',
].map((name, i) => ({ areaId: `JP${i + 1}`, name }))

/** 番組表を先の日付まで出す日数（今日を含まない）。 */
const FUTURE_DAYS = 6
/** radiko の番組表の 1 日は 5 時に始まる。 */
const DAY_START_HOUR = 5

function dateKey(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

/** 番組表上の「今日」（YYYYMMDD）。深夜 0〜5 時は前日。 */
export function guideToday(now: Date): string {
  return dateKey(new Date(now.getTime() - DAY_START_HOUR * 3_600_000))
}

/** 表示できる日付（古い順）。過去はタイムフリーで保存できる範囲まで。 */
export function guideDates(now: Date, pastDays: number): string[] {
  const base = new Date(now.getTime() - DAY_START_HOUR * 3_600_000)
  return Array.from({ length: pastDays + FUTURE_DAYS + 1 }, (_, i) => {
    const d = new Date(base)
    d.setDate(base.getDate() - pastDays + i)
    return dateKey(d)
  })
}

export type GuideAction =
  | 'save' // 放送済み: タイムフリーで保存できる
  | 'reserve' // 放送中・これから: 予約できる
  | 'reserved' // 予約中: 取り消せる
  | 'recording' // 放送中の録音中
  | 'saving' // 放送済み: タイムフリーで保存中
  | 'saved'
  | 'unavailable' // タイムフリー非対応の局、または期限切れ

/** 番組の行に出す操作。reservationStatus は同じ番組の予約があればその状態。 */
export function guideAction(input: {
  end: Date
  now: Date
  pastDays: number
  stationTimefree: boolean
  reservationStatus?: string
}): GuideAction {
  const { end, now, pastDays, stationTimefree, reservationStatus } = input
  if (reservationStatus === 'recorded') return 'saved'
  const requested = reservationStatus === 'pending' || reservationStatus === 'recording'
  if (requested && now >= end) return 'saving'
  if (reservationStatus === 'recording') return 'recording'
  if (requested) return 'reserved'
  if (now < end) return 'reserve'
  const ageDays = (now.getTime() - end.getTime()) / 86_400_000
  return stationTimefree && ageDays <= pastDays ? 'save' : 'unavailable'
}
