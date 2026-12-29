import { expect, it } from 'vitest'
import { listKeywords, openDb, upsertPrograms } from './db'
import { searchPrograms } from './program-search'
import type { Program } from './types'

it('放送局を指定して再検索でき、未選択に戻すと全局を表示する。キーワードは登録しない', () => {
  const db = openDb(':memory:')
  const base: Program = {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: '',
    programId: '',
    ft: '20260927100000',
    to: '20260927110000',
    durationSec: 3600,
    title: 'サンプル46の番組',
    performersText: '',
    description: '',
    info: '',
    performers: [],
  }
  upsertPrograms(db, [
    base,
    { ...base, stationId: 'QRR' },
    { ...base, source: 'nhk', stationId: 'r1' },
    { ...base, stationId: 'LFR', title: '別の番組' },
  ])
  expect(searchPrograms(db, 'サンプル', ['QRR']).map((h) => h.program.stationId)).toEqual(['QRR'])
  expect(
    searchPrograms(db, 'サンプル', ['TBS', 'r1'])
      .map((h) => h.program.stationId)
      .sort(),
  ).toEqual(['TBS', 'r1'])
  expect(searchPrograms(db, 'サンプル', ['LFR'])).toEqual([])
  expect(searchPrograms(db, 'サンプル', [])).toHaveLength(3)
  expect(searchPrograms(db, 'サンプル')).toHaveLength(3)
  expect(listKeywords(db)).toEqual([])
  db.close()
})
