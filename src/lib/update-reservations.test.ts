import { describe, expect, it, vi } from 'vitest'
import { openDb } from './db'
import { applyKeywordPreset, parsePreset } from './preset'
import { fetchStaleRadikoStations } from './epg-run'
import { updateReservations } from './update-reservations'

vi.mock('./config', () => ({ loadConfig: () => ({}) }))
vi.mock('./epg-run', () => ({ fetchStaleRadikoStations: vi.fn(), refreshEpg: vi.fn() }))
vi.mock('./listenable', () => ({
  hasAreaFreePlan: () => false,
  listenableStationIds: async () => ['TBS', 'LFR'],
  syncStationLimit: async () => {},
}))
vi.mock('./record-run', () => ({ startOnAirRecordings: vi.fn() }))
vi.mock('./scheduler', () => ({ scheduleReservationTasks: vi.fn() }))

describe('updateReservations', () => {
  it('停止中のキーワードでも、聴ける対象局の番組表を取得する', async () => {
    const db = openDb(':memory:')
    const preset = parsePreset(
      'rules',
      JSON.stringify({
        format: 'hinaroku-preset',
        version: 1,
        name: 'x',
        keywords: [{ keyword: '番組X', enabled: false, stations: ['TBS', 'LFR', 'STV'] }],
      }),
    )
    applyKeywordPreset(db, preset)

    await updateReservations(db)

    expect(vi.mocked(fetchStaleRadikoStations)).toHaveBeenCalledWith(db, {}, ['TBS', 'LFR'], {
      preferKeyStation: true,
      areaFree: false,
    })
    db.close()
  })
})
