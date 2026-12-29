import { describe, expect, it } from 'vitest'
import { parseAreaStations } from '../epg/radiko'
import { guideAction, guideDates, guideToday, PREFECTURES } from './guide'

const now = new Date(2026, 11, 27, 12, 0)
const daysAgo = (n: number): Date => new Date(now.getTime() - n * 86_400_000)

describe('PREFECTURES', () => {
  it('radiko のエリア ID に対応する 47 件を持つ', () => {
    expect(PREFECTURES).toHaveLength(47)
    expect(PREFECTURES[12]).toEqual({ areaId: 'JP13', name: '東京' })
    expect(PREFECTURES[46]).toEqual({ areaId: 'JP47', name: '沖縄' })
  })
})

describe('guideDates', () => {
  it('深夜 5 時前は前日を今日にする', () => {
    expect(guideToday(new Date(2026, 11, 27, 4, 59))).toBe('20261226')
    expect(guideToday(new Date(2026, 11, 27, 5, 0))).toBe('20261227')
  })

  it('タイムフリーの日数分の過去と 6 日先までを古い順に返す', () => {
    const dates = guideDates(now, 7)
    expect(dates).toHaveLength(14)
    expect(dates[0]).toBe('20261220')
    expect(dates.at(-1)).toBe('20270102')
  })
})

describe('guideAction', () => {
  const base = { now, pastDays: 7, stationTimefree: true }

  it('放送中・これからは予約、放送済みは期間内なら保存', () => {
    expect(guideAction({ ...base, end: new Date(2026, 11, 27, 13, 0) })).toBe('reserve')
    expect(guideAction({ ...base, end: daysAgo(6) })).toBe('save')
    expect(guideAction({ ...base, end: daysAgo(8) })).toBe('unavailable')
    expect(guideAction({ ...base, pastDays: 30, end: daysAgo(8) })).toBe('save')
  })

  it('タイムフリー非対応の局の放送済みは保存できない', () => {
    expect(guideAction({ ...base, stationTimefree: false, end: daysAgo(1) })).toBe('unavailable')
  })

  it('予約の状態を優先し、取り消し・失敗はもう一度操作できる', () => {
    expect(guideAction({ ...base, end: daysAgo(1), reservationStatus: 'recorded' })).toBe('saved')
    expect(guideAction({ ...base, end: daysAgo(1), reservationStatus: 'pending' })).toBe('saving')
    expect(guideAction({ ...base, end: new Date(2026, 11, 27, 13, 0), reservationStatus: 'pending' })).toBe('reserved')
    expect(guideAction({ ...base, end: new Date(2026, 11, 27, 13, 0), reservationStatus: 'recording' })).toBe(
      'recording',
    )
    expect(guideAction({ ...base, end: daysAgo(1), reservationStatus: 'canceled' })).toBe('save')
  })
})

describe('parseAreaStations', () => {
  it('局の一覧とタイムフリー対応を読む', () => {
    const xml =
      '<stations area_id="JP27"><station><id>ABC</id><name>ABCラジオ</name><timefree>1</timefree></station>' +
      '<station><id>X</id><name>X局</name><timefree>0</timefree></station></stations>'
    expect(parseAreaStations(xml)).toEqual([
      { id: 'ABC', name: 'ABCラジオ', timefree: true },
      { id: 'X', name: 'X局', timefree: false },
    ])
  })
})
