import { describe, expect, it, vi } from 'vitest'
import { openDb } from './db'
import { seedDefaultRegistrations } from './default-registrations'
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
    seedDefaultRegistrations(db)

    await updateReservations(db)

    expect(vi.mocked(fetchStaleRadikoStations)).toHaveBeenCalledWith(db, {}, ['TBS', 'LFR'], {
      preferKeyStation: true,
      areaFree: false,
    })
    db.close()
  })
})
