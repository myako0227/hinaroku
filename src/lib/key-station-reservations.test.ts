import { expect, it } from 'vitest'
import {
  addKeyword,
  getKeywordProgramStations,
  listReservations,
  openDb,
  updateReservationStatus,
  upsertReservation,
  type DB,
  type ReservationInput,
} from './db'
import { reserveMatches } from './match-run'
import { protectReservationFromStationUpdates } from './key-station-reservations'
import type { Program } from './types'

const before = { now: new Date('2099-09-01T00:00:00+09:00') }
function program(stationId: string, ft = '20990922100000', over: Partial<Program> = {}): Program {
  return {
    source: 'radiko',
    stationId,
    stationName: stationId,
    areaId: stationId === 'TBS' ? 'JP13' : 'JP27',
    programId: 'episode-' + stationId + ft,
    title: '番組X',
    ft,
    to: ft.slice(0, 8) + '110000',
    durationSec: 3600,
    performersText: '',
    description: '',
    info: '',
    performers: [],
    ...over,
  }
}
function input(p: Program): ReservationInput {
  return {
    source: p.source,
    stationId: p.stationId,
    stationName: p.stationName,
    areaId: p.areaId,
    programId: p.programId,
    title: p.title,
    ft: p.ft,
    toTime: p.to,
    url: p.url ?? '',
    matchedKeyword: '手動',
    matchedField: 'manual',
  }
}
function setup(): DB {
  const db = openDb(':memory:')
  addKeyword(db, '番組X', { preferKeyStation: true })
  reserveMatches(db, [program('TBS')], before)
  return db
}

it('優先局不在の週に代替予約し、放送前に優先局が戻れば仮予約だけ差し替える', () => {
  const db = setup()
  const fallback = program('MBS', '20990929100000')
  const preferred = program('TBS', '20990930100000')
  reserveMatches(db, [program('TBS'), fallback], before)
  expect(
    listReservations(db)
      .filter((r) => r.ft.startsWith('20990929'))
      .map((r) => r.station_id),
  ).toEqual(['MBS'])
  const result = reserveMatches(db, [program('TBS'), fallback, preferred], before)
  expect(result.reservationsReplaced).toBe(1)
  expect(listReservations(db).map((r) => r.station_id)).toEqual(['TBS', 'TBS'])
  expect(getKeywordProgramStations(db, 1)).toEqual([{ title: '番組X', stationKey: 'radiko:TBS' }])
  db.close()
})

it('優先局の放送予定が消えた場合も代替へ差し替え、再掲載されれば元へ戻る', () => {
  const db = setup()
  const fallback = program('MBS', '20990923100000')
  expect(reserveMatches(db, [fallback], before).reservationsReplaced).toBe(1)
  expect(listReservations(db).map((r) => r.station_id)).toEqual(['MBS'])
  expect(reserveMatches(db, [fallback, program('TBS')], before).reservationsReplaced).toBe(1)
  expect(listReservations(db).map((r) => r.station_id)).toEqual(['TBS'])
  db.close()
})

it('チェックなしのキーワードも要求した予約は、メタデータを含めそのまま残す', () => {
  const db = setup()
  const fallback = program('MBS', '20990929100000', { performersText: 'ゲスト' })
  reserveMatches(db, [fallback], before)
  addKeyword(db, 'ゲスト')
  reserveMatches(db, [fallback], before)
  const original = listReservations(db).find((r) => r.station_id === 'MBS')!
  const changed = { ...fallback, to: '20990929120000', stationName: '新しい局名' }
  reserveMatches(db, [changed, program('TBS', '20990930100000')], before)
  expect(listReservations(db).find((r) => r.id === original.id)).toEqual({
    ...original,
    matched_keyword: 'ゲスト',
    matched_field: 'performersText',
  })
  db.close()
})

it('手動予約を保護し、チェックありのキーワードに一致しても自動差し替えしない', () => {
  const db = setup()
  const fallback = program('MBS', '20990929100000')
  reserveMatches(db, [fallback], before)
  upsertReservation(db, input(fallback))
  protectReservationFromStationUpdates(db, input(fallback))
  const original = listReservations(db).find((r) => r.station_id === 'MBS')!
  reserveMatches(db, [fallback, program('TBS', '20990930100000')], before)
  expect(listReservations(db).find((r) => r.id === original.id)).toEqual(original)
  db.close()
})

it.each(['recording', 'recorded', 'canceled'] as const)('%s の予約は更新も削除もしない', (status) => {
  const db = setup()
  const fallback = program('MBS', '20990929100000')
  reserveMatches(db, [fallback], before)
  const original = listReservations(db).find((r) => r.station_id === 'MBS')!
  updateReservationStatus(db, original.id, status)
  reserveMatches(db, [fallback, program('TBS', '20990930100000')], before)
  expect(listReservations(db).find((r) => r.id === original.id)).toEqual({ ...original, status })
  expect(listReservations(db).filter((r) => r.ft >= fallback.ft)).toHaveLength(1)
  db.close()
})

it('代替局の放送開始後は優先局が戻っても切り替えない', () => {
  const db = setup()
  const fallback = program('MBS', '20990929100000')
  reserveMatches(db, [fallback], before)
  const result = reserveMatches(db, [fallback, program('TBS', '20990930100000')], {
    now: new Date('2099-09-29T10:01:00+09:00'),
  })
  expect(result.reservationsReplaced).toBe(0)
  expect(
    listReservations(db)
      .filter((r) => r.ft >= fallback.ft)
      .map((r) => r.station_id),
  ).toEqual(['MBS'])
  db.close()
})

it('キー局予約だけ終了時刻等を更新し、同一番組IDの日時移動にも追随する', () => {
  const db = setup()
  reserveMatches(db, [program('TBS', undefined, { to: '20990922120000', url: 'https://example.test/new' })], before)
  expect(listReservations(db)[0].to_time).toBe('20990922120000')
  expect(listReservations(db)[0].url).toBe('https://example.test/new')
  const rescheduled = program('TBS', '20990929100000', { programId: program('TBS').programId })
  expect(reserveMatches(db, [rescheduled], before).reservationsReplaced).toBe(1)
  expect(listReservations(db)).toHaveLength(1)
  expect(listReservations(db)[0].ft).toBe(rescheduled.ft)
  db.close()
})

it('チェックなしだけの従来予約は番組表変更後も一切更新しない', () => {
  const db = openDb(':memory:')
  addKeyword(db, '番組X')
  const programs = [program('MBS'), program('TBS')]
  reserveMatches(db, programs, before)
  const original = listReservations(db)
  reserveMatches(db, [program('MBS', undefined, { to: '20990922120000', stationName: '変更' })], before)
  expect(listReservations(db)).toEqual(original)
  db.close()
})

it('代替局で保存した次の週も、その局が放送していれば新たな局へ切り替えない', () => {
  const db = setup()
  reserveMatches(db, [program('MBS', '20990923100000')], before)
  const saved = listReservations(db)[0]
  updateReservationStatus(db, saved.id, 'recorded')
  reserveMatches(db, [program('MBS', '20990930100000'), program('ABC', '20990929100000')], before)
  expect(
    listReservations(db)
      .filter((r) => r.status === 'pending')
      .map((r) => r.station_id),
  ).toEqual(['MBS'])
  db.close()
})

it('チェックなしの既存予約に後からチェックありキーワードが一致しても更新対象にしない', () => {
  const db = openDb(':memory:')
  addKeyword(db, '出演者')
  const old = program('MBS', undefined, { performersText: '出演者' })
  reserveMatches(db, [old], before)
  const original = listReservations(db)[0]
  addKeyword(db, '番組X', { preferKeyStation: true })
  reserveMatches(db, [program('TBS'), { ...old, performersText: '', to: '20990922120000' }], before)
  expect(listReservations(db).find((r) => r.id === original.id)).toEqual(original)
  db.close()
})

it('地方局だけで登録した後に関東局が現れれば昇格し、不在週を挟んでも関東局の優先を保持する', () => {
  const db = openDb(':memory:')
  const keyword = addKeyword(db, '番組X', { preferKeyStation: true })
  const regional = program('MBS')
  const key = program('FMKEY', '20990923100000', { areaId: 'JP14' })
  reserveMatches(db, [regional], before)
  reserveMatches(db, [regional, key], before)
  expect(listReservations(db).map((row) => row.station_id)).toEqual(['FMKEY'])
  expect(getKeywordProgramStations(db, keyword.id)[0].stationKey).toBe('radiko:FMKEY')
  reserveMatches(db, [program('MBS', '20990929100000')], before)
  expect(getKeywordProgramStations(db, keyword.id)[0].stationKey).toBe('radiko:FMKEY')
  reserveMatches(db, [program('MBS', '20990929100000'), program('TBS', '20990930100000')], before)
  expect(getKeywordProgramStations(db, keyword.id)[0].stationKey).toBe('radiko:FMKEY')
  db.close()
})
