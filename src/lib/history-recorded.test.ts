import { describe, expect, it } from 'vitest'
import {
  getRecordedFile,
  hideRecordedHistory,
  listRecordedKeys,
  listRecordedPrograms,
  markRecorded,
  openDb,
  updateReservationStatus,
} from './db'
import { findReservation, requestReservation } from './manual-reservation'
import { reservationRecordKey } from './db'
import { reservationStatuses } from './reservation-statuses'

const input = {
  source: 'radiko' as const,
  stationId: 'TBS',
  stationName: 'TBSラジオ',
  areaId: 'JP13',
  programId: '',
  title: '番組',
  ft: '20261227200000',
  toTime: '20261227210000',
  url: '',
  matchedKeyword: '(手動)',
  matchedField: 'manual' as const,
}
const statusKey = `radiko|TBS|${input.ft}|番組`

function recorded() {
  const db = openDb(':memory:')
  requestReservation(db, input)
  const r = findReservation(db, input)!
  updateReservationStatus(db, r.id, 'recorded')
  const key = reservationRecordKey(r)
  markRecorded(db, { source: 'radiko', key, stationId: 'TBS', title: '番組', filePath: 'old.m4a' })
  return { db, key }
}

describe('録音済の判定は録音履歴に合わせる', () => {
  it('履歴にあれば録音済', () => {
    const { db } = recorded()
    expect(reservationStatuses(db)[statusKey]).toBe('recorded')
    requestReservation(db, input)
    expect(findReservation(db, input)?.status).toBe('recorded')
  })

  it('履歴を削除すると録音済ではなくなり、もう一度予約できる', () => {
    const { db, key } = recorded()
    hideRecordedHistory(db)
    expect(reservationStatuses(db)[statusKey]).toBeUndefined()
    expect(listRecordedKeys(db, 'radiko').has(key)).toBe(false)
    expect(getRecordedFile(db, 'radiko', key)).toBeNull()
    requestReservation(db, input)
    expect(findReservation(db, input)?.status).toBe('pending')
  })

  it('録音し直すと、新しい内容で履歴に戻る', () => {
    const { db, key } = recorded()
    hideRecordedHistory(db)
    markRecorded(db, { source: 'radiko', key, stationId: 'TBS', title: '番組', filePath: 'new.m4a' })
    expect(listRecordedPrograms(db).map((r) => r.file_path)).toEqual(['new.m4a'])
  })
})
