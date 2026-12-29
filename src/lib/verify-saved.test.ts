import { describe, expect, it, vi } from 'vitest'
import {
  claimReservation,
  listRecordedPrograms,
  listReservations,
  openDb,
  updateReservationStatus,
  upsertPrograms,
  upsertReservation,
} from './db'
import type { Config } from './config'
import { guideDate, isRetryDue, syncReservationTimes, verifyTime } from './guide-refresh'
import { reservationTaskWindow } from './scheduler'
import type { Program } from './types'
import { numberedName, verifySavedRecordings } from './verify-saved'

const config = {
  output_dir: 'out',
  radiko: { area_free: false, stations: [] },
  nhk: { areas: [], services: ['r1'] },
  tools: { ffmpeg_path: 'ffmpeg' },
  notify: { ntfy_topic: '' },
} satisfies Config

const program = (over: Partial<Program> = {}): Program => ({
  source: 'radiko',
  stationId: 'TBS',
  stationName: 'TBSラジオ',
  areaId: 'JP13',
  programId: '100',
  ft: '20261227200000',
  to: '20261227210000',
  durationSec: 3600,
  title: '番組X',
  performersText: '',
  description: '',
  info: '',
  performers: [],
  ...over,
})

function setup() {
  const db = openDb(':memory:')
  upsertReservation(db, {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: 'JP13',
    programId: '100',
    title: '番組X',
    ft: '20261227200000',
    toTime: '20261227210000',
    url: '',
    matchedKeyword: '番組X',
    matchedField: 'title',
  })
  return { db, id: listReservations(db)[0].id }
}

const moved = program({ ft: '20261227203000', to: '20261227213000' })

describe('定期取得した番組表への追従', () => {
  it('まだ保存していない予約の時刻を合わせる', () => {
    const { db } = setup()
    upsertPrograms(db, [moved])
    expect(syncReservationTimes(db)).toBe(1)
    expect(listReservations(db).map((r) => [r.ft, r.to_time])).toEqual([['20261227203000', '20261227213000']])
  })

  it('深夜の番組は前日の番組表にある', () => {
    expect(guideDate('20261228013000')).toBe('20261227')
  })

  it('同じ日の番組は、同じ時刻から照合する', () => {
    expect(verifyTime('20261227060000')).toEqual(verifyTime('20261228013000'))
  })
})

describe('翌日の確認', () => {
  const run = async (guide: Program[]) => {
    const { db, id } = setup()
    claimReservation(db, id)
    updateReservationStatus(db, id, 'recorded')
    const record = vi.fn().mockResolvedValue('new.m4a')
    const params = {
      db,
      config,
      secrets: { radiko: { mail: '', password: '' } },
      now: new Date(2026, 11, 28, 18, 0),
      fetch: vi.fn().mockResolvedValue(guide),
      record,
    }
    return { db, record, first: await verifySavedRecordings(params), second: await verifySavedRecordings(params) }
  }

  it('時刻が違えば、新しい時刻で一度だけ保存し直す', async () => {
    const { db, record, first, second } = await run([moved])
    expect([first, second, record.mock.calls.length]).toEqual([1, 0, 1])
    expect(record.mock.calls[0][0]).toMatchObject({ ft: '20261227203000', to: '20261227213000' })
    expect(listRecordedPrograms(db).map((r) => r.file_path)).toEqual(['new.m4a'])
  })

  it('時刻が同じなら何もしない', async () => {
    expect((await run([program()])).record).not.toHaveBeenCalled()
  })
})

describe('isRetryDue', () => {
  const ft = '20261227200000'

  it('翌日の昼から、1 日 1 回だけ試し直す', () => {
    const failed = new Date(2026, 11, 27, 21, 2).getTime()
    expect(isRetryDue(ft, failed, new Date(2026, 11, 28, 11, 0))).toBe(false)
    expect(isRetryDue(ft, failed, new Date(2026, 11, 28, 12, 0))).toBe(true)
    const retried = new Date(2026, 11, 28, 12, 0).getTime()
    expect(isRetryDue(ft, retried, new Date(2026, 11, 28, 23, 0))).toBe(false)
    expect(isRetryDue(ft, retried, new Date(2026, 11, 29, 12, 30))).toBe(true)
  })
})

describe('numberedName', () => {
  it('同じ名前があるときだけ (1) から番号を付ける', () => {
    expect(numberedName('d', 'a', () => false)).toBe('a')
    expect(numberedName('d', 'a', (path) => path.endsWith('a.m4a'))).toBe('a (1)')
  })
})

describe('reservationTaskWindow', () => {
  const res = { source: 'radiko', status: 'pending', ft: '20261227200000', to_time: '20261227210000' }

  it('radiko は終了の 2 分後。24 時間より先は、まだ登録しない', () => {
    expect(reservationTaskWindow(res, new Date(2026, 11, 27, 19, 0))?.start).toEqual(new Date(2026, 11, 27, 21, 2))
    expect(reservationTaskWindow(res, new Date(2026, 11, 26, 20, 0))).toBeNull()
    expect(reservationTaskWindow({ ...res, status: 'canceled' }, new Date(2026, 11, 27, 19, 0))).toBeNull()
  })
})
