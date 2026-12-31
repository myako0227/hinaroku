import { describe, expect, it } from 'vitest'
import {
  addKeyword,
  cancelReservation,
  getKeywordProgramStations,
  listReservations,
  openDb,
  setKeywordStations,
  setRowOrder,
  updateKeyword,
} from './db'
import { applyKeywordPriority, reserveMatches } from './match-run'
import type { Program } from './types'

// 番組の放送日より前の時刻で照合する（放送済みは予約されないため）。
const BEFORE = { now: new Date(2026, 5, 1) }

function program(over: Partial<Program>): Program {
  return {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: '',
    programId: '',
    ft: '20260701050000',
    to: '20260701060000',
    durationSec: 3600,
    title: '',
    performersText: '',
    description: '',
    info: '',
    performers: [],
    ...over,
  }
}

describe('キーワードの優先度', () => {
  it('後から上位のキーワードが一致したら、キーワードだけを付け替える', () => {
    const db = openDb(':memory:')
    addKeyword(db, 'ゲスト')
    addKeyword(db, '番組X')
    reserveMatches(db, [program({ title: '番組X' })], BEFORE)
    const before = listReservations(db)[0]
    reserveMatches(db, [program({ title: '番組X', performersText: 'ゲスト', to: '20260701070000' })], BEFORE)
    expect(listReservations(db)).toEqual([{ ...before, matched_keyword: 'ゲスト', matched_field: 'performersText' }])
    db.close()
  })

  it('並べ替えると、未録音の予約は上位のキーワードに付け替わる', () => {
    const db = openDb(':memory:')
    const first = addKeyword(db, '番組')
    const second = addKeyword(db, '番組X')
    const target = program({ title: '番組X' })
    reserveMatches(db, [target], BEFORE)
    expect(listReservations(db)[0].matched_keyword).toBe('番組')
    setRowOrder(db, 'keywords', [second.id, first.id])
    applyKeywordPriority(db, [target])
    expect(listReservations(db)[0].matched_keyword).toBe('番組X')
    db.close()
  })
})

describe('キーワードの優先度とキー放送局', () => {
  const tbs = program({ title: '番組X' })
  const mbs = program({ title: '番組X', stationId: 'MBS', areaId: 'JP27', performersText: 'ゲスト' })

  it('並べ替えても、その局を対象外にしたキーワードには付け替えない', () => {
    const db = openDb(':memory:')
    addKeyword(db, '番組X', { preferKeyStation: true })
    addKeyword(db, 'ゲスト')
    reserveMatches(db, [tbs, mbs], BEFORE)
    const keywordOf = () => listReservations(db).find((r) => r.station_id === 'MBS')?.matched_keyword
    expect(keywordOf()).toBe('ゲスト')
    applyKeywordPriority(db, [tbs, mbs])
    expect(keywordOf()).toBe('ゲスト')
    db.close()
  })

  it('並べ替え後に再照合しても予約は増減しない', () => {
    const db = openDb(':memory:')
    const first = addKeyword(db, '番組', { preferKeyStation: true })
    const second = addKeyword(db, '番組X', { preferKeyStation: true })
    reserveMatches(db, [tbs, mbs], BEFORE)
    setRowOrder(db, 'keywords', [second.id, first.id])
    applyKeywordPriority(db, [tbs, mbs])
    const result = reserveMatches(db, [tbs, mbs], BEFORE)
    expect(result).toMatchObject({ reservationsCreated: 0, reservationsReplaced: 0 })
    expect(listReservations(db).map((r) => [r.station_id, r.matched_keyword])).toEqual([['TBS', '番組X']])
    db.close()
  })
})

describe('reserveMatches', () => {
  it('チェックした新規キーワードは関東局だけを毎週予約し、選択を保存する', () => {
    const db = openDb(':memory:')
    const keyword = addKeyword(db, '番組X', { preferKeyStation: true })
    const first = [
      program({ stationId: 'MBS', areaId: 'JP27', title: '番組X' }),
      program({ stationId: 'TBS', areaId: 'JP13', title: '番組X', ft: '20260702050000' }),
    ]
    expect(reserveMatches(db, first, BEFORE).reservationsCreated).toBe(1)
    expect(getKeywordProgramStations(db, keyword.id)).toEqual([{ title: '番組X', stationKey: 'radiko:TBS' }])
    expect(reserveMatches(db, first, BEFORE).reservationsCreated).toBe(0)
    reserveMatches(
      db,
      [
        program({ stationId: 'MBS', title: '番組X', ft: '20260708050000' }),
        program({ stationId: 'TBS', title: '番組X', ft: '20260709050000' }),
      ],
      BEFORE,
    )
    expect(listReservations(db).map((r) => r.station_id)).toEqual(['TBS', 'TBS'])
    db.close()
  })

  it('優先局がない週は別局から予約し、次の週には元の優先局を使う', () => {
    const db = openDb(':memory:')
    addKeyword(db, '番組X', { preferKeyStation: true })
    reserveMatches(
      db,
      [
        program({ stationId: 'MBS', title: '番組X' }),
        program({ stationId: 'ABC', title: '番組X', ft: '20260702050000' }),
      ],
      BEFORE,
    )
    expect(
      reserveMatches(db, [program({ stationId: 'MBS', title: '番組X', ft: '20260708050000' })], BEFORE)
        .reservationsCreated,
    ).toBe(1)
    reserveMatches(
      db,
      [
        program({ stationId: 'MBS', title: '番組X', ft: '20260715050000' }),
        program({ stationId: 'ABC', title: '番組X', ft: '20260716050000' }),
      ],
      BEFORE,
    )
    expect(listReservations(db).map((r) => r.station_id)).toEqual(['ABC', 'MBS', 'ABC'])
    db.close()
  })

  it('対象局の指定を尊重し、対象外の関東局へ勝手に切り替えない', () => {
    const db = openDb(':memory:')
    const keyword = addKeyword(db, '番組X', { preferKeyStation: true })
    setKeywordStations(db, keyword.id, ['MBS'])
    reserveMatches(
      db,
      [program({ stationId: 'MBS', title: '番組X' }), program({ stationId: 'TBS', title: '番組X' })],
      BEFORE,
    )
    expect(listReservations(db).map((r) => r.station_id)).toEqual(['MBS'])
    db.close()
  })

  it('既存キーワードは全局を従来どおり予約し、再登録でも優先設定を変更しない', () => {
    const db = openDb(':memory:')
    const old = addKeyword(db, '番組X')
    expect(old.preferKeyStation).toBe(false)
    expect(addKeyword(db, '番組X', { preferKeyStation: true }).preferKeyStation).toBe(false)
    reserveMatches(
      db,
      [program({ stationId: 'MBS', title: '番組X' }), program({ stationId: 'TBS', title: '番組X' })],
      BEFORE,
    )
    expect(listReservations(db)).toHaveLength(2)
    expect(getKeywordProgramStations(db, old.id)).toEqual([])
    db.close()
  })

  it('同じ番組に既存の全局キーワードも一致すれば、その既存予約条件は維持する', () => {
    const db = openDb(':memory:')
    addKeyword(db, '番組X', { preferKeyStation: true })
    addKeyword(db, '出演者')
    reserveMatches(
      db,
      [
        program({ stationId: 'MBS', title: '番組X', performersText: '出演者' }),
        program({ stationId: 'TBS', title: '番組X', performersText: '出演者' }),
      ],
      BEFORE,
    )
    expect(listReservations(db)).toHaveLength(2)
    db.close()
  })
  it('一致した番組を予約に登録し、再実行しても重複しない', () => {
    const db = openDb(':memory:')
    addKeyword(db, '大島由香里')
    const programs = [
      program({ ft: '20260701050000', title: '大島由香里 MORNING', performersText: '大島由香里' }),
      program({ ft: '20260701070000', title: 'ニュース', performersText: '田中' }),
    ]

    const first = reserveMatches(db, programs, BEFORE)
    expect(first.matched).toBe(1)
    expect(first.reservationsCreated).toBe(1)
    expect(listReservations(db)).toHaveLength(1)

    const second = reserveMatches(db, programs, BEFORE)
    expect(second.matched).toBe(1)
    expect(second.reservationsCreated).toBe(0)
    expect(listReservations(db)).toHaveLength(1)

    db.close()
  })

  it('無効キーワードのみなら予約は作られない', () => {
    const db = openDb(':memory:')
    const kw = addKeyword(db, '大島由香里')
    updateKeyword(db, kw.id, { enabled: false })
    const result = reserveMatches(db, [program({ title: '大島由香里 MORNING' })], BEFORE)
    expect(result.reservationsCreated).toBe(0)
    expect(listReservations(db)).toHaveLength(0)
    db.close()
  })

  it('複数キーワードが同一番組(同一局・同一放送日時・同一番組名)に一致しても予約は1件', () => {
    const db = openDb(':memory:')
    addKeyword(db, '大島由香里')
    addKeyword(db, 'モーニング') // 別キーワードだが同じ番組に一致する
    const prog = program({
      ft: '20260701050000',
      title: '大島由香里のモーニング',
      performersText: '大島由香里',
    })
    const first = reserveMatches(db, [prog], BEFORE)
    expect(first.reservationsCreated).toBe(1)
    expect(listReservations(db)).toHaveLength(1)

    // キーワード追加後の再照合に相当。UNIQUE(source,station_id,ft,title)で二重予約されない。
    const second = reserveMatches(db, [prog], BEFORE)
    expect(second.reservationsCreated).toBe(0)
    expect(listReservations(db)).toHaveLength(1)
    db.close()
  })
})

describe('放送済みの番組', () => {
  it('キーワードでは、放送が終わった番組を予約しない', () => {
    const db = openDb(':memory:')
    addKeyword(db, '番組X')
    const ended = program({ title: '番組X' })
    const onAir = program({ title: '番組X', stationId: 'MBS', ft: '20260701110000', to: '20260701130000' })
    reserveMatches(db, [ended, onAir], { now: new Date(2026, 6, 1, 12, 0) })
    expect(listReservations(db).map((r) => r.station_id)).toEqual(['MBS'])
    db.close()
  })
})

describe('キーワードを登録し直したとき', () => {
  it('取り消した予約を予約中に戻す。定期実行では戻さない', () => {
    const db = openDb(':memory:')
    const keyword = addKeyword(db, '番組X')
    const target = [program({ title: '番組X' })]
    reserveMatches(db, target, BEFORE)
    cancelReservation(db, listReservations(db)[0].id)
    reserveMatches(db, target, BEFORE)
    expect(listReservations(db)[0].status).toBe('canceled')
    reserveMatches(db, target, { ...BEFORE, reviveKeywordIds: [keyword.id] })
    expect(listReservations(db)[0].status).toBe('pending')
    db.close()
  })
})

describe('重複録音防止を後から入れる', () => {
  it('入れる前に予約した回は残し、以降の番組はキー局だけを予約する', () => {
    const db = openDb(':memory:')
    const { id } = addKeyword(db, '番組X')
    const pair = (day: string) =>
      ['TBS', 'MBS'].map((stationId) =>
        program({
          title: '番組X',
          stationId,
          areaId: stationId === 'TBS' ? 'JP13' : 'JP27',
          ft: `${day}050000`,
          to: `${day}060000`,
        }),
      )
    reserveMatches(db, pair('20260701'), BEFORE)
    updateKeyword(db, id, { preferKeyStation: true })
    reserveMatches(db, [...pair('20260701'), ...pair('20260708')], BEFORE)

    const reserved = listReservations(db)
      .filter((r) => r.status === 'pending')
      .map((r) => `${r.ft.slice(0, 8)}:${r.station_id}`)
      .sort()
    expect(reserved).toEqual(['20260701:MBS', '20260701:TBS', '20260708:TBS'])
    db.close()
  })
})
