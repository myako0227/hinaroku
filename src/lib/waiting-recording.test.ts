import { describe, expect, it } from 'vitest'
import {
  cancelFromQueue,
  claimReservation,
  hideCanceledRecordings,
  setReservationProgress,
  listReservations,
  openDb,
  restoreReservation,
  updateReservationStatus,
  upsertReservation,
} from './db'
import { claimWaitingReservation, isUpcomingReservation, isWaitingForRecording } from './record-run'

const now = new Date(2026, 6, 1, 12, 0, 0)
const reservation = { source: 'radiko', status: 'pending', to_time: '20260701110000' }

describe('isWaitingForRecording', () => {
  it('放送が終わって録音が始まっていない radiko の予約は、録音待ち', () => {
    expect(isWaitingForRecording(reservation, now)).toBe(true)
  })

  it.each([
    ['放送前・放送中', { to_time: '20260701130000' }],
    ['録音中', { status: 'recording' }],
    ['録音済み', { status: 'recorded' }],
    ['キャンセル', { status: 'canceled' }],
    ['radiko 以外', { source: 'nhk' }],
    ['終了時刻が不明', { to_time: '' }],
  ])('%sは含めない', (_, over) => {
    expect(isWaitingForRecording({ ...reservation, ...over }, now)).toBe(false)
  })
})

describe('claimWaitingReservation', () => {
  function setup(days: readonly string[]) {
    const db = openDb(':memory:')
    for (const day of days) {
      upsertReservation(db, {
        source: 'radiko',
        stationId: 'TBS',
        stationName: 'TBSラジオ',
        areaId: 'JP13',
        programId: '',
        title: `番組${day}`,
        ft: `${day}100000`,
        toTime: `${day}110000`,
        url: '',
        matchedKeyword: '(手動)',
        matchedField: 'manual',
      })
    }
    return db
  }

  it('放送から何日たっていても、上限を超えて待った予約を、空きができ次第すべて引き継ぐ', () => {
    const db = setup(['20260620', '20260621', '20260622', '20260630'])
    const taken: number[] = []

    const first = claimWaitingReservation(db, now)
    const second = claimWaitingReservation(db, now)
    expect(claimWaitingReservation(db, now)).toBeNull()

    for (let next = first; next; next = claimWaitingReservation(db, now)) {
      taken.push(next.id)
      updateReservationStatus(db, next.id, 'recorded')
    }
    taken.push(second!.id)

    expect(taken.sort()).toEqual(
      listReservations(db)
        .map((r) => r.id)
        .sort(),
    )
    db.close()
  })

  it('タイムフリーの期間を過ぎた予約は引き継がない', () => {
    const db = setup(['20260501'])

    expect(claimWaitingReservation(db, now)).toBeNull()
    db.close()
  })
})

describe('isUpcomingReservation', () => {
  const future = { status: 'pending', to_time: '20260701130000', hidden: 0 }
  const past = { ...future, to_time: '20260701110000' }

  it('放送前・放送中の予約と録音は、次回予約に出す', () => {
    expect(isUpcomingReservation(future, now)).toBe(true)
    expect(isUpcomingReservation({ ...future, status: 'recording' }, now)).toBe(true)
  })

  it('放送済みの番組の録音中・録音待ちは、次回予約に出さない', () => {
    expect(isUpcomingReservation(past, now)).toBe(false)
    expect(isUpcomingReservation({ ...past, status: 'recording' }, now)).toBe(false)
  })

  it('キャンセルした予約は、履歴を削除するまで残す', () => {
    expect(isUpcomingReservation({ ...past, status: 'canceled' }, now)).toBe(true)
    expect(isUpcomingReservation({ ...past, status: 'canceled', hidden: 1 }, now)).toBe(false)
  })
})

describe('録音履歴の画面からのキャンセル', () => {
  it('録音中と録音待ちのどちらだったかを残し、戻すと消える', () => {
    const db = openDb(':memory:')
    for (const ft of ['20260701080000', '20260701090000']) {
      upsertReservation(db, {
        source: 'radiko',
        stationId: 'TBS',
        stationName: 'TBSラジオ',
        areaId: 'JP13',
        programId: '',
        title: `番組${ft}`,
        ft,
        toTime: '20260701100000',
        url: '',
        matchedKeyword: '(手動)',
        matchedField: 'manual',
      })
    }
    const [recording, waiting] = listReservations(db)
    updateReservationStatus(db, recording!.id, 'recording')

    expect(cancelFromQueue(db, recording!.id)).toBe(true)
    expect(cancelFromQueue(db, waiting!.id)).toBe(true)
    const canceled = listReservations(db)
    expect(canceled.map((r) => [r.status, r.canceled_from])).toEqual([
      ['canceled', 'recording'],
      ['canceled', 'waiting'],
    ])
    expect(canceled.some((r) => isUpcomingReservation(r, now))).toBe(false)

    expect(hideCanceledRecordings(db)).toBe(2)
    expect(listReservations(db).every((r) => r.hidden)).toBe(true)

    expect(restoreReservation(db, waiting!.id)).toBe(true)
    expect(listReservations(db).find((r) => r.id === waiting!.id)?.canceled_from).toBe('')
    db.close()
  })
})

describe('放送後の録音の進み具合', () => {
  it('書き込んだ値が読め、録音し直すと 0 に戻る', () => {
    const db = openDb(':memory:')
    upsertReservation(db, {
      source: 'radiko',
      stationId: 'TBS',
      stationName: 'TBSラジオ',
      areaId: 'JP13',
      programId: '',
      title: '番組',
      ft: '20260701080000',
      toTime: '20260701100000',
      url: '',
      matchedKeyword: '(手動)',
      matchedField: 'manual',
    })
    const id = listReservations(db)[0]!.id

    setReservationProgress(db, id, 50)
    expect(listReservations(db)[0]!.progress).toBe(50)

    claimReservation(db, id, now)
    expect(listReservations(db)[0]!.progress).toBe(0)
    db.close()
  })
})
