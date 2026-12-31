import { describe, expect, it } from 'vitest'
import { addKeyword, listKeywords, listReservations, openDb, upsertPrograms, listPrograms, updateKeyword } from './db'
import { reserveMatches } from './match-run'
import { deleteRules, releaseReservations } from './rule-delete'
import type { Program } from './types'

const BEFORE = { now: new Date(2026, 5, 1) }

function program(title: string, performersText: string, ft: string): Program {
  return {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: 'JP13',
    programId: ft,
    ft,
    to: `${ft.slice(0, 8)}235900`,
    durationSec: 3600,
    title,
    performersText,
    description: '',
    info: '',
    performers: [],
  }
}

function setup(opts: { preferKeyStation?: boolean } = {}) {
  const db = openDb(':memory:')
  const first = addKeyword(db, '番組X', opts)
  addKeyword(db, 'ゲスト', opts)
  upsertPrograms(db, [program('番組X', 'ゲスト', '20260701050000'), program('番組X 単独', '', '20260702050000')])
  reserveMatches(db, listPrograms(db), BEFORE)
  return { db, first }
}

const states = (db: ReturnType<typeof openDb>) =>
  listReservations(db).map((r) => [r.title, r.status, r.matched_keyword])

describe('deleteRules', () => {
  it('取り消すときも、残るキーワードに一致する予約は残して付け替える', () => {
    const { db, first } = setup()
    expect(deleteRules(db, [first.id], { cancel: true }).map((r) => r.title)).toEqual(['番組X 単独'])
    expect(listKeywords(db).map((k) => k.keyword)).toEqual(['ゲスト'])
    expect(states(db)).toEqual([
      ['番組X 単独', 'canceled', '番組X'],
      ['番組X', 'pending', 'ゲスト'],
    ])
  })

  it('両方のキーワードを削除すると、どの予約も取り消す', () => {
    const { db } = setup()
    const ids = listKeywords(db).map((k) => k.id)
    expect(deleteRules(db, ids, { cancel: true })).toHaveLength(2)
  })

  it('無効にするときの取り消しは、キーワードを残す', () => {
    const { db, first } = setup()
    expect(releaseReservations(db, [first.id], { cancel: true }).map((r) => r.title)).toEqual(['番組X 単独'])
    expect(listKeywords(db)).toHaveLength(2)
  })

  it('有効に戻して予約し直すと、取り消した予約が戻る', () => {
    const { db, first } = setup()
    releaseReservations(db, [first.id], { cancel: true })
    updateKeyword(db, first.id, { keyword: '番組X', enabled: false })
    updateKeyword(db, first.id, { keyword: '番組X', enabled: true })
    reserveMatches(db, listPrograms(db), { ...BEFORE, reviveKeywordIds: [first.id] })
    expect(listReservations(db).map((r) => r.status)).toEqual(['pending', 'pending'])
  })

  it.each([false, true])('取り消さないときは、次の照合後も予約が残る（キー局指定 %s）', (preferKeyStation) => {
    const { db } = setup({ preferKeyStation })
    const ids = listKeywords(db).map((k) => k.id)
    deleteRules(db, ids, { cancel: false })
    reserveMatches(db, listPrograms(db), BEFORE)
    expect(listReservations(db).map((r) => r.status)).toEqual(['pending', 'pending'])
  })
})
