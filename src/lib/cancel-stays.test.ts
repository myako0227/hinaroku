import { describe, expect, it } from 'vitest'
import { addKeyword, cancelReservation, hideCanceledReservations, listReservations, openDb } from './db'
import { reserveMatches } from './match-run'
import type { Program } from './types'

const BEFORE = { now: new Date(2026, 5, 1) }

function program(over: Partial<Program> = {}): Program {
  return {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: 'JP13',
    programId: '100',
    ft: '20260701050000',
    to: '20260701060000',
    durationSec: 3600,
    title: '番組X',
    performersText: '',
    description: '',
    info: '',
    performers: [],
    ...over,
  }
}

/** 予約を取り消してから番組表が after に変わり、定期実行で照合し直したあとの予約。 */
function rematch(after: Program[], opts: { preferKeyStation?: boolean; before?: Program[] } = {}) {
  const db = openDb(':memory:')
  addKeyword(db, '番組X', { preferKeyStation: opts.preferKeyStation })
  reserveMatches(db, opts.before ?? [program()], BEFORE)
  for (const r of listReservations(db)) cancelReservation(db, r.id)
  hideCanceledReservations(db)
  reserveMatches(db, after, BEFORE)
  return listReservations(db).map((r) => [r.station_id, r.ft, r.status])
}

describe('取り消した予約は、定期実行で復活しない', () => {
  it('番組表がそのまま', () => {
    expect(rematch([program()])).toEqual([['TBS', '20260701050000', 'canceled']])
  })

  it('番組名が変わった', () => {
    expect(rematch([program({ title: '番組X ゲストあり', programId: '101' })])).toEqual([
      ['TBS', '20260701050000', 'canceled'],
    ])
  })

  it('開始時刻が変わった', () => {
    expect(rematch([program({ ft: '20260701051500' })])).toEqual([['TBS', '20260701051500', 'canceled']])
  })

  it('翌週の回は、新しく予約する', () => {
    expect(rematch([program({ ft: '20260708050000', to: '20260708060000' })]).map((r) => r[2])).toContain('pending')
  })

  it('キー局指定でも、同じ回を別の局で予約し直さない', () => {
    const both = [program(), program({ stationId: 'MBS', areaId: 'JP27', programId: '200' })]
    const result = rematch(both, { preferKeyStation: true, before: both })
    expect(result.map((r) => r[2])).not.toContain('pending')
  })
})
