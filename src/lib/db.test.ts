import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addKeyword,
  updateKeyword,
  addPodcast,
  deletePodcast,
  deleteKeyword,
  getEpgStatus,
  getKeywordProgramStations,
  getNhkAreas,
  getPodcast,
  listKeywords,
  listPodcasts,
  openDb,
  programKey,
  recordEpgFetch,
  reservationRecordKey,
  setKeywordStations,
  setRowOrder,
  rememberKeywordProgramStations,
} from './db'
import type { Program } from './types'

it('キー局優先のキーワードは、固定局が再起動後も残る。削除時は固定局も消す', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hinaroku-key-station-'))
  const path = join(dir, 'db.sqlite')
  try {
    const db = openDb(path)
    expect(addKeyword(db, '通常のキーワード').preferKeyStation).toBe(false)
    const keyword = addKeyword(db, '新規キーワード', { preferKeyStation: true })
    rememberKeywordProgramStations(db, keyword.id, [{ title: '番組X', stationKey: 'radiko:ABC' }])
    rememberKeywordProgramStations(db, keyword.id, [{ title: '番組X', stationKey: 'radiko:TBS' }])
    db.close()
    const reopened = openDb(path)
    expect(listKeywords(reopened).find((k) => k.id === keyword.id)?.preferKeyStation).toBe(true)
    expect(getKeywordProgramStations(reopened, keyword.id)).toEqual([{ title: '番組X', stationKey: 'radiko:TBS' }])
    deleteKeyword(reopened, keyword.id)
    expect(getKeywordProgramStations(reopened, keyword.id)).toEqual([])
    reopened.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('旧 DB の programs（地域を含まない UNIQUE）は作り直され、地域違いの同じ時刻の番組が共存できる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hinaroku-programs-'))
  const path = join(dir, 'db.sqlite')
  try {
    const legacy = new Database(path)
    legacy.exec(`CREATE TABLE programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, station_id TEXT NOT NULL,
      station_name TEXT NOT NULL DEFAULT '', area_id TEXT NOT NULL DEFAULT '', program_id TEXT NOT NULL DEFAULT '',
      ft TEXT NOT NULL DEFAULT '', to_time TEXT NOT NULL DEFAULT '', duration_sec INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '', performers_text TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
      info TEXT NOT NULL DEFAULT '', performers TEXT NOT NULL DEFAULT '[]', url TEXT NOT NULL DEFAULT '',
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (source, station_id, ft)
    );
    INSERT INTO programs (source, station_id, ft, title) VALUES ('nhk', 'r1', '20991201100000', '既存の番組');`)
    legacy.close()

    const db = openDb(path)
    // 既存の行は残る
    expect(db.prepare('SELECT title FROM programs').all()).toEqual([{ title: '既存の番組' }])
    // 同じ局・時刻でも、地域が違えば別の番組として入る
    const ins = db.prepare("INSERT INTO programs (source, station_id, ft, area_id, title) VALUES ('nhk','r1',?,?,?)")
    ins.run('20991201100000', '130', '東京の番組')
    ins.run('20991201100000', '270', '大阪の番組')
    expect(db.prepare('SELECT COUNT(*) AS n FROM programs').get()).toEqual({ n: 3 })
    // 同じ地域・同じ時刻は重複できない
    expect(() => ins.run('20991201100000', '270', '重複')).toThrow()
    db.close()

    // 再起動しても作り直しは繰り返さない（冪等）
    const reopened = openDb(path)
    expect(reopened.prepare('SELECT COUNT(*) AS n FROM programs').get()).toEqual({ n: 3 })
    reopened.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('NHK 監視エリア設定 (settings)', () => {
  it('新規 DB は既定エリア 130 がシードされる', () => {
    const db = openDb(':memory:')
    expect(getNhkAreas(db)).toEqual(['130'])
    db.close()
  })
})

describe('重複防止キー（programKey / reservationRecordKey）', () => {
  function program(over: Partial<Program>): Program {
    return {
      source: 'podcast',
      stationId: 'show',
      stationName: '',
      areaId: '',
      programId: '',
      ft: '20260708050000',
      to: '',
      durationSec: 0,
      title: 't',
      performersText: '',
      description: '',
      info: '',
      performers: [],
      ...over,
    }
  }
  function row(over: { source: string; program_id: string; url: string; station_id: string; ft: string }) {
    return over
  }

  it('radiko/NHK は 局ID:開始時刻', () => {
    expect(programKey(program({ source: 'radiko', stationId: 'TBS', ft: '20260708050000' }))).toBe('TBS:20260708050000')
    expect(
      reservationRecordKey(row({ source: 'nhk', program_id: 'x', url: 'y', station_id: 'r1', ft: '20260708050000' })),
    ).toBe('r1:20260708050000')
  })

  it('podcast は GUID 最優先', () => {
    expect(programKey(program({ programId: 'guid-1', url: 'https://x/a.mp3' }))).toBe('guid-1')
    expect(
      reservationRecordKey(
        row({
          source: 'podcast',
          program_id: 'guid-1',
          url: 'https://x/a.mp3',
          station_id: 'show',
          ft: '20260708050000',
        }),
      ),
    ).toBe('guid-1')
  })

  it('podcast は GUID 空なら url、両方空なら 局ID:開始時刻', () => {
    expect(programKey(program({ programId: '', url: 'https://x/a.mp3' }))).toBe('https://x/a.mp3')
    expect(programKey(program({ programId: '', url: undefined, stationId: 'show', ft: '20260708050000' }))).toBe(
      'show:20260708050000',
    )
    expect(
      reservationRecordKey(
        row({ source: 'podcast', program_id: '', url: '', station_id: 'show', ft: '20260708050000' }),
      ),
    ).toBe('show:20260708050000')
  })

  it('同一エピソードなら programKey と reservationRecordKey は一致する（dedup 整合）', () => {
    const p = program({ programId: '', url: 'https://x/a.mp3', stationId: 'show', ft: '20260708050000' })
    const key = reservationRecordKey(
      row({ source: p.source, program_id: p.programId, url: p.url ?? '', station_id: p.stationId, ft: p.ft }),
    )
    expect(programKey(p)).toBe(key)
  })
})

describe('ポッドキャスト購読 CRUD (podcasts)', () => {
  it('追加・一覧・取得・削除ができ、url は UNIQUE（重複は既存を返す）', () => {
    const db = openDb(':memory:')
    const a = addPodcast(db, 'https://example.com/feed.xml', 'サンプル')
    expect(a.url).toBe('https://example.com/feed.xml')
    expect(a.name).toBe('サンプル')
    expect(listPodcasts(db)).toHaveLength(1)
    expect(getPodcast(db, a.id)?.name).toBe('サンプル')

    // 同一 url は重複追加されず既存を返す
    const dup = addPodcast(db, 'https://example.com/feed.xml', '別名')
    expect(dup.id).toBe(a.id)
    expect(listPodcasts(db)).toHaveLength(1)

    deletePodcast(db, a.id)
    expect(listPodcasts(db)).toHaveLength(0)
    expect(getPodcast(db, a.id)).toBeNull()
    db.close()
  })

  it('空 URL は拒否・前後空白は trim', () => {
    const db = openDb(':memory:')
    expect(() => addPodcast(db, '  ')).toThrow()
    const p = addPodcast(db, '  https://x/feed  ', '  名前  ')
    expect(p.url).toBe('https://x/feed')
    expect(p.name).toBe('名前')
    db.close()
  })
})

describe('キーワードの対象放送局 (keyword.stations)', () => {
  it('新規キーワードは stations 空配列（全局対象）', () => {
    const db = openDb(':memory:')
    expect(addKeyword(db, '大島由香里').stations).toEqual([])
    db.close()
  })
  it('setKeywordStations で保存・読み出し（trim・空除去・重複除去）', () => {
    const db = openDb(':memory:')
    const k = addKeyword(db, '大島由香里')
    setKeywordStations(db, k.id, [' TBS ', 'QRR', 'TBS', ''])
    expect(listKeywords(db).find((x) => x.id === k.id)?.stations).toEqual(['TBS', 'QRR'])
    // 空配列に戻せる
    setKeywordStations(db, k.id, [])
    expect(listKeywords(db).find((x) => x.id === k.id)?.stations).toEqual([])
    db.close()
  })
})

describe('EPG 取得ステータス (recordEpgFetch/getEpgStatus)', () => {
  it('未記録なら null、記録後は成功/件数/日時が読める', () => {
    const db = openDb(':memory:')
    expect(getEpgStatus(db, 'radiko')).toBeNull()
    recordEpgFetch(db, 'radiko', { ok: true, programs: 372 })
    const s = getEpgStatus(db, 'radiko')
    expect(s?.ok).toBe(true)
    expect(s?.programs).toBe(372)
    expect(s?.error).toBe('')
    expect(s?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    db.close()
  })
  it('失敗は ok=false とエラー要約を保持', () => {
    const db = openDb(':memory:')
    recordEpgFetch(db, 'nhk', { ok: false, programs: 0, error: '取得に失敗' })
    const s = getEpgStatus(db, 'nhk')
    expect(s?.ok).toBe(false)
    expect(s?.error).toBe('取得に失敗')
    db.close()
  })
})

describe('登録リストの並べ替え (sort_order / setRowOrder)', () => {
  it('新規登録は末尾に並び、setRowOrder で並びを入れ替えられる', () => {
    const db = openDb(':memory:')
    const a = addPodcast(db, 'https://a.example/rss', 'A')
    const b = addPodcast(db, 'https://b.example/rss', 'B')
    const c = addPodcast(db, 'https://c.example/rss', 'C')
    expect(listPodcasts(db).map((p) => p.name)).toEqual(['A', 'B', 'C'])

    setRowOrder(db, 'podcasts', [c.id, a.id, b.id])
    expect(listPodcasts(db).map((p) => p.name)).toEqual(['C', 'A', 'B'])

    // 並べ替えたあとに登録したものは末尾に付く（先頭に割り込まない）
    addPodcast(db, 'https://d.example/rss', 'D')
    expect(listPodcasts(db).map((p) => p.name)).toEqual(['C', 'A', 'B', 'D'])
    db.close()
  })

  it('存在しない id や欠けた id が混ざっても残りの並びは保存される', () => {
    const db = openDb(':memory:')
    const a = addPodcast(db, 'https://a.example/rss', 'A')
    const b = addPodcast(db, 'https://b.example/rss', 'B')
    addPodcast(db, 'https://c.example/rss', 'C') // 一覧に含めない（sort_order は据え置き）
    setRowOrder(db, 'podcasts', [b.id, 999999, a.id])
    expect(listPodcasts(db).map((p) => p.name)).toEqual(['B', 'A', 'C'])
    db.close()
  })
})

describe('updateKeyword の重複録音防止', () => {
  it('登録した後から入れたり外したりできる', () => {
    const db = openDb(':memory:')
    const { id } = addKeyword(db, '番組X')
    updateKeyword(db, id, { preferKeyStation: true })
    expect(listKeywords(db)[0].preferKeyStation).toBe(true)
    updateKeyword(db, id, { preferKeyStation: false })
    expect(listKeywords(db)[0].preferKeyStation).toBe(false)
    db.close()
  })
})
