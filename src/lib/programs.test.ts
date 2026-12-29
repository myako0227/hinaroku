import { describe, expect, it } from 'vitest'
import { getProgramByKey, listPrograms, openDb, prunePrograms, upsertPrograms } from './db'
import { searchPrograms } from './program-search'
import type { Program } from './types'

function program(over: Partial<Program>): Program {
  return {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: '',
    programId: '',
    ft: '20260701050000',
    to: '20260701060000',
    durationSec: 3600,
    title: '',
    performersText: '',
    description: '',
    info: '',
    performers: [],
    ...over,
  }
}

describe('programs テーブル: 地域（area_id）違いの重複を作らない', () => {
  it('radiko: 同じ局・時刻で area_id が変わったら、古い行を消して 1 行にする', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [program({ areaId: '', title: '地域なしで取得' })])
    upsertPrograms(db, [program({ areaId: 'JP13', title: 'エリアフリーで取得' })])
    const rows = listPrograms(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ areaId: 'JP13', title: 'エリアフリーで取得' })
    db.close()
  })

  it('NHK: 以前の地域の同じ時刻の番組は、新しい地域の番組に置き換わる', () => {
    const db = openDb(':memory:')
    const nhk = (areaId: string, title: string): Program =>
      program({ source: 'nhk', stationId: 'r1', stationName: 'ラジオ第1', areaId, title })
    upsertPrograms(db, [nhk('', '移行前の行'), nhk('130', '東京の番組')])
    expect(listPrograms(db)).toHaveLength(1)
    upsertPrograms(db, [nhk('270', '大阪の番組')])
    const rows = listPrograms(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ areaId: '270', title: '大阪の番組' })
    db.close()
  })

  it('局や時刻が違う番組は消さない', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [program({ areaId: 'JP13' }), program({ areaId: '', stationId: 'QRR' })])
    upsertPrograms(db, [program({ areaId: '', ft: '20260701060000' })])
    expect(listPrograms(db)).toHaveLength(3)
    db.close()
  })
})

describe('programs テーブル（EPG 永続化）', () => {
  it('保存した番組を ft 昇順で返し、performers(JSON) を往復できる', () => {
    const db = openDb(':memory:')
    const n = upsertPrograms(db, [
      program({ ft: '20260701070000', title: '朝' }),
      program({ ft: '20260701050000', title: '早朝', performers: ['大島由香里', '田中'] }),
    ])
    expect(n).toBe(2)
    const rows = listPrograms(db)
    expect(rows.map((r) => r.ft)).toEqual(['20260701050000', '20260701070000'])
    expect(rows[0].performers).toEqual(['大島由香里', '田中'])
    db.close()
  })

  it('同一(source, station_id, ft)は上書き更新される（重複行を作らない）', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [program({ ft: '20260701050000', title: '旧タイトル' })])
    upsertPrograms(db, [program({ ft: '20260701050000', title: '新タイトル', description: '差し替え' })])
    const rows = listPrograms(db)
    expect(rows).toHaveLength(1)
    expect(rows[0].title).toBe('新タイトル')
    expect(rows[0].description).toBe('差し替え')
    db.close()
  })

  it('getProgramByKey は自然キーで引き、無ければ null', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [program({ ft: '20260701050000', title: 'ヒット' })])
    expect(getProgramByKey(db, 'radiko', 'TBS', '20260701050000')?.title).toBe('ヒット')
    expect(getProgramByKey(db, 'radiko', 'TBS', '20260701999999')).toBeNull()
    db.close()
  })

  it('prunePrograms は cutoff より古い ft を削除する', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [
      program({ ft: '20260701050000', title: '古い' }),
      program({ ft: '20260710050000', title: '新しい' }),
    ])
    const deleted = prunePrograms(db, '20260705000000')
    expect(deleted).toBe(1)
    expect(listPrograms(db).map((r) => r.title)).toEqual(['新しい'])
    db.close()
  })
})

describe('searchPrograms（保存済み EPG のキーワード検索）', () => {
  it('タイトル・概要・出演者いずれに含まれても拾い、一致フィールドを返す', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [
      program({ ft: '20260701050000', title: 'あさnavi', description: '今日のゲストは大島由香里さん' }),
      program({ ft: '20260701070000', title: '大島由香里の部屋', performersText: '大島由香里' }),
      program({ ft: '20260701090000', title: 'ニュース', performers: ['田中'] }),
    ])
    const hits = searchPrograms(db, '大島由香里')
    expect(hits).toHaveLength(2)
    // 概要にしか出演者名が無い回も拾える（キャスト欄に載らないゲストへの対応）
    const byFt = new Map(hits.map((h) => [h.program.ft, h.field]))
    expect(byFt.get('20260701050000')).toBe('description')
    expect(byFt.get('20260701070000')).toBe('title')
    db.close()
  })

  it('空クエリは空配列', () => {
    const db = openDb(':memory:')
    upsertPrograms(db, [program({ title: '何か' })])
    expect(searchPrograms(db, '   ')).toEqual([])
    db.close()
  })
})
