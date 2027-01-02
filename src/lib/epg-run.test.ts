import { afterEach, describe, expect, it, vi } from 'vitest'
import * as radiko from '../epg/radiko'
import type { Config } from './config'
import {
  addKeyword,
  setKeywordStations,
  getKeyStationIds,
  listPrograms,
  listReservations,
  openDb,
  recordEpgFetch,
  recordStationFetch,
  upsertPrograms,
} from './db'
import { fetchStaleRadikoStations, RADIKO_NO_TARGET_ERROR, refreshEpg } from './epg-run'
import { reserveMatches } from './match-run'
import type { Program } from './types'

afterEach(() => vi.restoreAllMocks())

function makeConfig(radikoStations: string[]): Config {
  return {
    output_dir: 'out',
    radiko: { area_free: false, stations: radikoStations },
    nhk: { areas: ['130'], services: ['r1'] },
    tools: { ffmpeg_path: 'ffmpeg' },
    notify: { ntfy_topic: '' },
  }
}

describe('refreshEpg の取得ガード（番組表は1日1回）', () => {
  it('取得成功局の未来番組だけ更新し、失敗局の番組表とチェックなし予約は残す', async () => {
    const db = openDb(':memory:')
    const base: Program = {
      source: 'radiko',
      stationId: 'TBS',
      stationName: 'TBS',
      areaId: 'JP13',
      programId: 'old',
      title: '番組X',
      ft: '20990927100000',
      to: '20990927110000',
      durationSec: 3600,
      performersText: '',
      description: '',
      info: '',
      performers: [],
    }
    upsertPrograms(db, [base, { ...base, stationId: 'QRR' }])
    setKeywordStations(db, addKeyword(db, '番組X').id, ['TBS', 'QRR'])
    reserveMatches(db, listPrograms(db))
    const originalReservations = listReservations(db)
    setKeywordStations(db, addKeyword(db, '別番組', { preferKeyStation: true }).id, ['TBS'])
    vi.spyOn(radiko, 'fetchStations').mockResolvedValue([])
    vi.spyOn(radiko, 'fetchWeeklyPrograms').mockImplementation(async (station) => {
      if (station === 'QRR') throw new Error('取得失敗')
      return [{ ...base, ft: '20990927120000', to: '20990927130000', programId: 'updated' }]
    })
    await refreshEpg(db, makeConfig([]), {
      areaFree: false,
      force: true,
      now: new Date('2099-09-27T00:00:00+09:00'),
    })
    expect(
      listPrograms(db)
        .filter((p) => p.stationId === 'TBS')
        .map((p) => p.ft),
    ).toEqual(['20990927120000'])
    expect(
      listPrograms(db)
        .filter((p) => p.stationId === 'QRR')
        .map((p) => p.ft),
    ).toEqual(['20990927100000'])
    expect(listReservations(db)).toEqual(originalReservations)
    db.close()
  })
  it('キー局優先が有効ならエリアフリー無効でも局の地域情報を取得し、関東局を保持する', async () => {
    const db = openDb(':memory:')
    setKeywordStations(db, addKeyword(db, '新規', { preferKeyStation: true }).id, ['KEY'])
    const stations = vi.spyOn(radiko, 'fetchStations').mockResolvedValue([
      { id: 'KEY', name: '関東局', areaId: 'JP14', areafree: true, timefree: true },
      { id: 'OTHER', name: '地方局', areaId: 'JP27', areafree: true, timefree: true },
    ])
    const programs = vi.spyOn(radiko, 'fetchWeeklyPrograms').mockResolvedValue([])
    await refreshEpg(db, makeConfig([]), { force: true, areaFree: false })
    expect(stations).toHaveBeenCalledOnce()
    expect(programs).toHaveBeenCalledWith(
      'KEY',
      new Map([
        ['KEY', 'JP14'],
        ['OTHER', 'JP27'],
      ]),
    )
    expect(getKeyStationIds(db)).toContain('KEY')
    expect(getKeyStationIds(db)).not.toContain('OTHER')
    db.close()
  })
  it('前回成功から24h未満ならソース単位でスキップし、ネットワークに行かない', async () => {
    const db = openDb(':memory:')
    // 直近に成功取得済みとして記録（now 基準で fresh）
    recordEpgFetch(db, 'radiko', { ok: true, programs: 10 })

    const res = await refreshEpg(db, makeConfig(['TBS']), { now: new Date() })
    expect(res.radiko.refreshed).toBe(false)
    db.close()
  })

  it('キーワードが無ければ取得せずスキップ', async () => {
    const db = openDb(':memory:')
    const res = await refreshEpg(db, makeConfig([]), { now: new Date(), areaFree: false })
    expect(res.radiko.refreshed).toBe(false)
    expect(res.radiko.error).toBe(RADIKO_NO_TARGET_ERROR)
    db.close()
  })
})

describe('fetchStaleRadikoStations: 確認前に、番組表が無いか古い局だけを取得する', () => {
  const now = new Date('2099-09-27T00:00:00+09:00')
  const program = (stationId: string): Program => ({
    source: 'radiko',
    stationId,
    stationName: stationId,
    areaId: 'JP13',
    programId: stationId,
    title: `${stationId}の番組`,
    ft: '20990927100000',
    to: '20990927110000',
    durationSec: 3600,
    performersText: '',
    description: '',
    info: '',
    performers: [],
  })

  it('24 時間以内に取得した局は取得せず、無い局と古い局だけを取得する', async () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [program('TBS'), program('LFR')])
    recordStationFetch(db, 'TBS', new Date(now.getTime() - 23 * 3_600_000))
    recordStationFetch(db, 'LFR', new Date(now.getTime() - 24 * 3_600_000))
    const fetch = vi.spyOn(radiko, 'fetchWeeklyPrograms').mockImplementation(async (id) => [program(id)])
    const failed = await fetchStaleRadikoStations(db, makeConfig([]), ['TBS', 'QRR', 'LFR'], { now, areaFree: false })
    expect(failed).toBe(0)
    expect(fetch.mock.calls.map((c) => c[0]).sort()).toEqual(['LFR', 'QRR'])
    expect(
      listPrograms(db)
        .map((p) => p.stationId)
        .sort(),
    ).toEqual(['LFR', 'QRR', 'TBS'])
  })

  it('局を選んでいなければ聴ける全局を取得し、失敗した局の数を返す', async () => {
    const db = openDb(':memory:')
    vi.spyOn(radiko, 'fetchHomeAreaId').mockResolvedValue('JP13')
    vi.spyOn(radiko, 'fetchAreaStations').mockResolvedValue([
      { id: 'TBS', name: 'TBS', timefree: true },
      { id: 'QRR', name: 'QRR', timefree: true },
    ])
    vi.spyOn(radiko, 'fetchWeeklyPrograms').mockRejectedValue(new Error('失敗'))
    expect(await fetchStaleRadikoStations(db, makeConfig([]), [], { now, areaFree: false })).toBe(2)
  })
})

describe('定期取得の対象局', () => {
  const run = async (stations: string[][], areaFree: boolean): Promise<string[]> => {
    const db = openDb(':memory:')
    stations.forEach((picked, i) => setKeywordStations(db, addKeyword(db, `番組${i}`).id, picked))
    vi.spyOn(radiko, 'fetchStations').mockResolvedValue(
      ['TBS', 'ABC', 'HBC'].map((id) => ({ id, name: id, areaId: 'JP13', areafree: true, timefree: true })),
    )
    vi.spyOn(radiko, 'fetchHomeAreaId').mockResolvedValue('JP13')
    vi.spyOn(radiko, 'fetchAreaStations').mockResolvedValue([{ id: 'TBS', name: 'TBS', timefree: true }])
    const fetch = vi.spyOn(radiko, 'fetchWeeklyPrograms').mockResolvedValue([])
    fetch.mockClear()
    await refreshEpg(db, makeConfig([]), { force: true, areaFree })
    return fetch.mock.calls.map((c) => c[0]).sort()
  }

  it('すべてのキーワードに対象局があれば、その局だけ', async () => {
    expect(await run([['ABC'], ['HBC']], true)).toEqual(['ABC', 'HBC'])
  })

  it('対象局の無いキーワードがあれば、聴ける全局（エリアフリー無しは地域の局）', async () => {
    expect(await run([['ABC'], []], true)).toEqual(['ABC', 'HBC', 'TBS'])
    expect(await run([[]], false)).toEqual(['TBS'])
  })
})

describe('30 日プランの過去分の取得', () => {
  const now = new Date('2099-09-27T12:00:00+09:00')
  const day = 86_400_000
  const setup = () => {
    const db = openDb(':memory:')
    const weekly = vi.spyOn(radiko, 'fetchWeeklyPrograms').mockResolvedValue([])
    const daily = vi.spyOn(radiko, 'fetchDatePrograms').mockResolvedValue([])
    weekly.mockClear()
    daily.mockClear()
    const run = (at: Date, pastDays = 30, includePast = true) =>
      fetchStaleRadikoStations(db, makeConfig([]), ['TBS'], { now: at, areaFree: false, includePast, pastDays })
    return { db, daily, run }
  }

  it('週間番組表より前の日を 30 日前まで取得する', async () => {
    const { daily, run } = setup()
    expect(await run(now)).toBe(0)
    const dates = daily.mock.calls.map((c) => c[1])
    expect(dates).toHaveLength(24)
    expect(dates[0]).toBe('20990828')
    expect(dates.at(-1)).toBe('20990920')
  })

  it('一度そろえた局は取り直さず、7 日を超えて空いたら取り直す', async () => {
    const { daily, run } = setup()
    await run(now)
    daily.mockClear()
    await run(new Date(now.getTime() + 2 * day))
    await run(new Date(now.getTime() + 8 * day))
    expect(daily).not.toHaveBeenCalled()
    await run(new Date(now.getTime() + 20 * day))
    expect(daily).toHaveBeenCalledTimes(24)
  })

  it('7 日プランと、過去分を求めない取得では取らない', async () => {
    const { daily, run } = setup()
    await run(now, 7)
    await run(new Date(now.getTime() + 2 * day), 30, false)
    expect(daily).not.toHaveBeenCalled()
  })

  it('週間番組表を取得したばかりの局でも、過去分がなければ取得する', async () => {
    const { daily, run } = setup()
    await run(now, 7)
    await run(now)
    expect(daily).toHaveBeenCalledTimes(24)
  })

  it('失敗した局は数えて、次の取得で取り直す', async () => {
    const { daily, run } = setup()
    daily.mockRejectedValueOnce(new Error('失敗'))
    expect(await run(now)).toBe(1)
    daily.mockClear()
    expect(await run(now)).toBe(0)
    expect(daily).toHaveBeenCalledTimes(24)
  })

  it('30 日プランは 30 日分を残し、7 日プランに変わると消して、戻したら取り直す', async () => {
    const { db, daily, run } = setup()
    await run(now)
    const old = { source: 'radiko' as const, stationId: 'TBS', stationName: 'TBS', areaId: '', programId: 'old' }
    const rest = { title: '古い回', durationSec: 3600, performersText: '', description: '', info: '', performers: [] }
    upsertPrograms(db, [{ ...old, ...rest, ft: '20990901100000', to: '20990901110000' }])
    await refreshEpg(db, makeConfig([]), { now, areaFree: false, pastDays: 30 })
    expect(listPrograms(db)).toHaveLength(1)
    await refreshEpg(db, makeConfig([]), { now, areaFree: false, pastDays: 7 })
    expect(listPrograms(db)).toHaveLength(0)
    daily.mockClear()
    await run(now)
    expect(daily).toHaveBeenCalledTimes(24)
  })
})
