import { afterEach, describe, expect, it, vi } from 'vitest'
import * as radiko from '../epg/radiko'
import type { Config } from './config'
import { addKeyword, openDb, setKeywordStations } from './db'
import { fetchPastForSearch } from './search-guide'
import { setAvailableStations } from './station-availability'

afterEach(() => vi.restoreAllMocks())

const config: Config = {
  output_dir: 'out',
  radiko: { area_free: false, stations: [] },
  nhk: { areas: ['130'], services: ['r1'] },
  tools: { ffmpeg_path: 'ffmpeg' },
  notify: { ntfy_topic: '' },
}

describe('fetchPastForSearch: 30 日プランの検索で、対象局の過去分を取得する', () => {
  const setup = () => {
    const db = openDb(':memory:')
    setKeywordStations(db, addKeyword(db, '番組X').id, ['TBS', 'QRR'])
    addKeyword(db, '全局')
    const weekly = vi.spyOn(radiko, 'fetchWeeklyPrograms').mockResolvedValue([])
    const daily = vi.spyOn(radiko, 'fetchDatePrograms').mockResolvedValue([])
    weekly.mockClear()
    daily.mockClear()
    const run = (q: string, stations: string[] = [], pastDays = 30) =>
      fetchPastForSearch(db, config, q, stations, { areaFree: false, pastDays })
    const fetched = () => [...new Set(daily.mock.calls.map((c) => c[0]))].sort()
    return { db, daily, weekly, run, fetched }
  }

  it('登録済みキーワードの対象局を取得する', async () => {
    const { run, fetched } = setup()
    expect(await run('番組X')).toBe(0)
    expect(fetched()).toEqual(['QRR', 'TBS'])
  })

  it('検索で局を指定したら、その局を取得する', async () => {
    const { run, fetched } = setup()
    await run('番組X', ['LFR'])
    expect(fetched()).toEqual(['LFR'])
  })

  it('聴けない局は取得しない', async () => {
    const { db, run, fetched } = setup()
    setAvailableStations(db, ['TBS'])
    await run('番組X')
    expect(fetched()).toEqual(['TBS'])
  })

  it('対象局の無いキーワード、未登録の言葉、7 日プランでは取得しない', async () => {
    const { run, daily, weekly } = setup()
    await run('全局')
    await run('未登録')
    await run('番組X', [], 7)
    expect(daily).not.toHaveBeenCalled()
    expect(weekly).not.toHaveBeenCalled()
  })
})
