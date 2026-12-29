import { describe, expect, it } from 'vitest'
import { cancelReservation, claimReservation, listReservations, openDb, upsertReservation } from './db'
import { captureLiveWithRetry } from './radiko'

const input = {
  source: 'radiko' as const,
  stationId: 'TBS',
  stationName: 'TBSラジオ',
  areaId: 'JP13',
  programId: '1',
  title: '番組',
  ft: '20261228100000',
  toTime: '20261228110000',
  url: '',
  matchedKeyword: '(手動)',
  matchedField: 'manual' as const,
}

describe('録音中のキャンセル', () => {
  it('放送中の録音は取り消せて、放送後の保存中は取り消せない', () => {
    const db = openDb(':memory:')
    upsertReservation(db, input)
    const id = listReservations(db)[0].id
    claimReservation(db, id)
    expect(cancelReservation(db, id, new Date(2026, 11, 28, 11, 30))).toBe(false)
    expect(cancelReservation(db, id, new Date(2026, 11, 28, 10, 30))).toBe(true)
    expect(listReservations(db)[0].status).toBe('canceled')
  })

  it('中断されたら再接続せず、失敗にもしない', async () => {
    let aborted = false
    let attempts = 0
    const files = await captureLiveWithRetry(600, {
      capture: async () => {
        attempts++
        aborted = true
        throw new Error('killed')
      },
      nextPath: () => 'a.m4a',
      fileSize: () => 0,
      remove: () => {},
      now: () => 0,
      sleep: async () => {},
      aborted: () => aborted,
    })
    expect(files).toEqual([])
    expect(attempts).toBe(1)
  })
})
