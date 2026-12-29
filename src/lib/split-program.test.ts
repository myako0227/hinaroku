import { describe, expect, it } from 'vitest'
import { addKeyword, listPrograms, listReservations, openDb, upsertPrograms, type DB } from './db'
import { syncReservationTimes } from './guide-refresh'
import { reserveMatches } from './match-run'
import type { Program } from './types'

// radiko は、1つの番組を (1) (2) に分けて、同じ番組 ID で番組表に載せることがある。

const BEFORE = { now: new Date(2026, 5, 1) }

function part(title: string, ft: string, to: string): Program {
  return {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: 'JP13',
    programId: '100',
    ft: `20260701${ft}`,
    to: `20260701${to}`,
    durationSec: 3600,
    title,
    performersText: 'ゲスト',
    description: '',
    info: '',
    performers: [],
  }
}

const parts = [part('番組 (1)', '083000', '100000'), part('番組 (2)', '100000', '110000')]

function match(db: DB, programs: readonly Program[]): string[] {
  db.prepare('DELETE FROM programs').run()
  upsertPrograms(db, programs)
  reserveMatches(db, listPrograms(db), BEFORE)
  syncReservationTimes(db)
  return listReservations(db)
    .filter((r) => r.status === 'pending')
    .map((r) => `${r.title} ${r.ft.slice(8, 12)}-${r.to_time.slice(8, 12)}`)
    .sort()
}

describe.each([false, true])('番組 ID が同じ分割番組（キー局指定 %s）', (preferKeyStation) => {
  it('両方を予約し、照合を繰り返しても時刻は変わらない', () => {
    const db = openDb(':memory:')
    addKeyword(db, 'ゲスト', { preferKeyStation })
    const both = ['番組 (1) 0830-1000', '番組 (2) 1000-1100']

    expect(match(db, parts)).toEqual(both)
    expect(match(db, parts)).toEqual(both)
    db.close()
  })

  it('両方の時刻がずれたら、それぞれの予約を合わせる', () => {
    const db = openDb(':memory:')
    addKeyword(db, 'ゲスト', { preferKeyStation })
    match(db, parts)

    const moved = [part('番組 (1)', '090000', '103000'), part('番組 (2)', '103000', '113000')]

    expect(match(db, moved)).toEqual(['番組 (1) 0900-1030', '番組 (2) 1030-1130'])
    db.close()
  })
})

describe.each([false, true])('同じ番組名の分割番組（キー局指定 %s）', (preferKeyStation) => {
  const same = [part('番組', '130000', '140000'), part('番組', '140000', '150000')]

  it('13時台と14時台の両方を予約し、照合を繰り返しても変わらない', () => {
    const db = openDb(':memory:')
    addKeyword(db, 'ゲスト', { preferKeyStation })
    const both = ['番組 1300-1400', '番組 1400-1500']

    expect(match(db, same)).toEqual(both)
    expect(match(db, same)).toEqual(both)
    db.close()
  })

  it('両方の時刻がずれたら、それぞれの予約を合わせる', () => {
    const db = openDb(':memory:')
    addKeyword(db, 'ゲスト', { preferKeyStation })
    match(db, same)

    const moved = [part('番組', '133000', '143000'), part('番組', '143000', '153000')]

    expect(match(db, moved)).toEqual(['番組 1330-1430', '番組 1430-1530'])
    db.close()
  })
})
