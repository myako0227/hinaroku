import { describe, expect, it } from 'vitest'
import { addKeyword, claimReservation, listReservations, openDb, upsertReservation } from './db'
import { requestReservation } from './manual-reservation'
import { reserveMatches } from './match-run'
import { recordDueReservations, startOnAirRecordings, isWaitingForRecording } from './record-run'
import { setAvailableStations, stationFilter } from './station-availability'
import type { Program } from './types'

const now = new Date(2026, 6, 1, 12, 0, 0)

function program(stationId: string, ft: string, to: string): Program {
  return {
    source: 'radiko',
    stationId,
    stationName: stationId,
    areaId: 'JP13',
    programId: `${stationId}-${ft}`,
    title: '日向の番組',
    performers: [],
    performersText: '',
    info: '',
    durationSec: 3600,
    description: '',
    ft,
    to,
    url: '',
  }
}

const future = [program('TBS', '20260701130000', '20260701140000'), program('BSS', '20260701130000', '20260701140000')]

function input(stationId: string, ft = '20260701100000', toTime = '20260701110000') {
  return {
    source: 'radiko' as const,
    stationId,
    stationName: stationId,
    areaId: 'JP13',
    programId: '',
    title: '番組',
    ft,
    toTime,
    url: '',
    matchedKeyword: '(手動)',
    matchedField: 'manual' as const,
  }
}

const stations = (db: ReturnType<typeof openDb>) => listReservations(db).map((r) => r.station_id)

describe('聴けない地域の局', () => {
  it('予約を作らず、聴けるように戻すと作る', () => {
    const db = openDb(':memory:')
    addKeyword(db, '日向')

    setAvailableStations(db, ['TBS'])
    reserveMatches(db, future, { now })
    requestReservation(db, input('BSS'))
    expect(stations(db)).toEqual(['TBS'])

    setAvailableStations(db, null)
    reserveMatches(db, future, { now })
    expect(stations(db).sort()).toEqual(['BSS', 'TBS'])
    db.close()
  })

  it('作成済みの予約は録音せず、予約は残して、聴けるように戻すと録音できる', async () => {
    const db = openDb(':memory:')
    upsertReservation(db, input('BSS'))
    upsertReservation(db, input('BSS', '20260701113000', '20260701123000'))
    const [past] = listReservations(db)
    setAvailableStations(db, ['TBS'])
    const started: number[] = []
    const start = async (id: number) => started.push(id) > 0

    expect(claimReservation(db, past!.id, now)).toBe(false)
    expect(await startOnAirRecordings(db, { now, start })).toBe(0)
    const result = await recordDueReservations({
      db,
      config: { tools: { ffmpeg_path: 'ffmpeg' } } as never,
      secrets: { radiko: { mail: '', password: '' } } as never,
      now,
      startLive: start,
    })
    expect(result).toEqual({ recorded: 0, failed: 0, skipped: 0, pending: 0, live: 0 })
    expect(started).toEqual([])
    expect(listReservations(db).map((r) => r.status)).toEqual(['pending', 'pending'])

    setAvailableStations(db, null)
    expect(claimReservation(db, past!.id, now)).toBe(true)
    db.close()
  })

  it('radiko 以外は制限しない', () => {
    const db = openDb(':memory:')
    setAvailableStations(db, ['TBS'])
    expect(stationFilter(db)('nhk', 'r1')).toBe(true)
    expect(stationFilter(db)('radiko', 'BSS')).toBe(false)
    expect(isWaitingForRecording({ source: 'radiko', status: 'pending', to_time: '20260701110000' }, now)).toBe(true)
    db.close()
  })
})
