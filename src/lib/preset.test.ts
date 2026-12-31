import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addKeyword,
  addPodcast,
  listKeywords,
  listPodcasts,
  listPrograms,
  listReservations,
  openDb,
  setKeywordSchedule,
  setKeywordStations,
  updateKeyword,
  upsertPrograms,
  type DB,
} from './db'
import { reserveMatches } from './match-run'
import {
  applyKeywordPreset,
  applyPodcastPreset,
  exportRegistrations,
  listBundledPresets,
  savePresetFile,
  deletePresetFile,
  parsePreset,
  PresetError,
  toKeywordItem,
  type KeywordPreset,
} from './preset'
import type { Program } from './types'

function keyword(
  text: string,
  patch: Partial<KeywordPreset['keywords'][number]> = {},
): KeywordPreset['keywords'][number] {
  return {
    keyword: text,
    enabled: true,
    preferKeyStation: false,
    days: [],
    startTime: '',
    endTime: '',
    stations: [],
    ...patch,
  }
}

const preset = (keywords: KeywordPreset['keywords']): KeywordPreset => ({ name: 'テスト', keywords })

const file = (body: object): string => JSON.stringify({ format: 'hinaroku-preset', version: 1, ...body })

const texts = (db: DB) => listKeywords(db).map((k) => k.keyword)

describe('toKeywordItem / parsePreset', () => {
  it('登録しているキーワードをプリセットの形にすると、そのまま読み込める', () => {
    const db = openDb(':memory:')
    const { id } = addKeyword(db, '番組X, ゲスト', { preferKeyStation: true })
    setKeywordStations(db, id, ['TBS', 'LFR'])
    setKeywordSchedule(db, id, { days: [1, 3], startTime: '05:00', endTime: '07:00' })
    updateKeyword(db, id, { enabled: false })

    const read = parsePreset(
      'rules',
      `\uFEFF${file({ name: ' 移行用 ', keywords: listKeywords(db).map(toKeywordItem) })}`,
    )

    expect(read).toEqual({
      name: '移行用',
      keywords: [
        keyword('番組X, ゲスト', {
          enabled: false,
          preferKeyStation: true,
          days: [1, 3],
          startTime: '05:00',
          endTime: '07:00',
          stations: ['TBS', 'LFR'],
        }),
      ],
    })
    db.close()
  })

  it.each([
    ['rules', 'JSON でない', 'abc'],
    ['rules', '別の形式', JSON.stringify({ keywords: [] })],
    ['rules', 'ポッドキャストの', file({ name: 'x', podcasts: [] })],
    ['rules', 'キーワードが空の', file({ name: 'x', keywords: [{ keyword: ' ' }] })],
    ['podcasts', 'キーワードの', file({ name: 'x', keywords: [] })],
    ['podcasts', 'http でない URL の', file({ name: 'x', podcasts: [{ url: 'file:///c:/a', name: '' }] })],
  ] as const)('%s の欄では、%s ファイルを読み込まない', (kind, _label, text) => {
    expect(() => parsePreset(kind, text)).toThrow(PresetError)
  })

  it('省略した条件は初期値にして、重複は先の 1 件にする', () => {
    const read = parsePreset(
      'rules',
      file({ name: 'x', keywords: [{ keyword: ' 番組X ' }, { keyword: '番組X', enabled: false }] }),
    )

    expect(read.keywords).toEqual([keyword('番組X')])
  })
})

describe('applyKeywordPreset', () => {
  it.each([
    [false, [true, []]],
    [true, [false, ['TBS']]],
  ])('登録していないものは末尾に足し、登録済みは指定に合わせる（overwrite: %s）', (overwrite, expected) => {
    const db = openDb(':memory:')
    addKeyword(db, '残る')
    addKeyword(db, '番組X')

    applyKeywordPreset(db, preset([keyword('番組Z'), keyword('番組X', { enabled: false, stations: ['TBS'] })]), {
      overwrite,
    })

    expect(texts(db)).toEqual(['残る', '番組X', '番組Z'])
    const x = listKeywords(db).find((k) => k.keyword === '番組X')
    expect([x?.enabled, x?.stations]).toEqual(expected)
    db.close()
  })

  function reserved() {
    const db = openDb(':memory:')
    addKeyword(db, '番組X')
    const program: Program = {
      source: 'radiko',
      stationId: 'TBS',
      stationName: 'TBSラジオ',
      areaId: 'JP13',
      programId: '1',
      ft: '20260701050000',
      to: '20260701060000',
      durationSec: 3600,
      title: '番組X',
      performersText: 'ゲスト',
      description: '',
      info: '',
      performers: [],
    }
    upsertPrograms(db, [program])
    reserveMatches(db, listPrograms(db), { now: new Date(2026, 5, 1) })
    return db
  }
  const states = (db: DB) => listReservations(db).map((r) => [r.status, r.matched_keyword])

  it('取り消した予約を戻すのは、足したキーワードと、停止から有効にしたキーワード', () => {
    const db = openDb(':memory:')
    const active = addKeyword(db, '有効')
    const stopped = addKeyword(db, '停止')
    updateKeyword(db, stopped.id, { enabled: false })

    const ids = applyKeywordPreset(
      db,
      preset([keyword('有効'), keyword('停止'), keyword('新規'), keyword('新規の停止', { enabled: false })]),
      { overwrite: true },
    )

    const added = listKeywords(db).find((k) => k.keyword === '新規')
    expect(ids).toEqual([stopped.id, added?.id])
    expect(ids).not.toContain(active.id)
    db.close()
  })

  it('上書きでキーワードが停止になっても、予約は取り消さない', () => {
    const db = reserved()

    applyKeywordPreset(db, preset([keyword('番組X', { enabled: false })]), { overwrite: true })

    expect(states(db)).toEqual([['pending', '番組X']])
    db.close()
  })
})

describe('applyPodcastPreset', () => {
  const next = {
    name: 'テスト',
    podcasts: [
      { url: 'https://example.com/b', name: 'B' },
      { url: 'https://example.com/a', name: '新しい名前' },
      { url: 'https://example.com/new-url', name: '同じ名前' },
    ],
  }

  it.each([
    [
      false,
      [
        ['https://example.com/a', '今の名前'],
        ['https://example.com/old-url', '同じ名前'],
        ['https://example.com/b', 'B'],
      ],
    ],
    [
      true,
      [
        ['https://example.com/a', '新しい名前'],
        ['https://example.com/new-url', '同じ名前'],
        ['https://example.com/b', 'B'],
      ],
    ],
  ])('URL か表示名が同じ番組は、指定に合わせて上書きする（%s）', (overwrite, expected) => {
    const db = openDb(':memory:')
    addKeyword(db, '番組X')
    addPodcast(db, 'https://example.com/a', '今の名前')
    addPodcast(db, 'https://example.com/old-url', '同じ名前')

    applyPodcastPreset(db, next, { overwrite })

    expect(listPodcasts(db).map((p) => [p.url, p.name])).toEqual(expected)
    expect(texts(db)).toEqual(['番組X'])
    db.close()
  })
})

describe('savePresetFile', () => {
  it('新しい名前は追加し、同じ名前は置き換える', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hinaroku-preset-'))
    writeFileSync(join(dir, 'a.json'), file({ name: 'A', keywords: [{ keyword: '古い' }] }))

    expect(savePresetFile('rules', { name: 'A', keywords: [keyword('番組X')] }, dir)).toBe('a.json')
    expect(savePresetFile('rules', { name: '../B:', keywords: [] }, dir)).toBe('.._B_.json')
    expect(savePresetFile('rules', { name: 'CON', keywords: [] }, dir)).toBe('preset-CON.json')
    expect(savePresetFile('rules', { name: 'a', keywords: [] }, dir)).toBe('a (2).json')

    const saved = listBundledPresets('rules', dir).find((p) => p.id === 'a.json')
    expect(saved?.preset).toEqual({ name: 'A', keywords: [keyword('番組X')] })
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('exportRegistrations', () => {
  it('キーワードとポッドキャストを、プリセットとして読める 1 つの内容にする', () => {
    const db = openDb(':memory:')
    addKeyword(db, '番組X')
    addPodcast(db, 'https://example.com/a', 'A')
    addPodcast(db, 'example.com/b')

    const text = JSON.stringify(exportRegistrations(db))

    expect(parsePreset('rules', text).keywords).toEqual([keyword('番組X')])
    expect(parsePreset('podcasts', text).podcasts).toEqual([{ url: 'https://example.com/a', name: 'A' }])
    db.close()
  })
})

describe('deletePresetFile', () => {
  it('一覧にあるプリセットだけを削除する', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hinaroku-preset-'))
    const id = savePresetFile('rules', { name: 'A', keywords: [] }, dir)

    expect(deletePresetFile('rules', `../${id}`, dir)).toBe(false)
    expect(deletePresetFile('rules', id, dir)).toBe(true)
    expect(listBundledPresets('rules', dir)).toEqual([])
    expect(deletePresetFile('rules', id, dir)).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('listBundledPresets', () => {
  it('フォルダの中の読めるプリセットだけを返す', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hinaroku-preset-'))
    writeFileSync(join(dir, 'a.json'), file({ name: 'A', keywords: [] }))
    writeFileSync(join(dir, 'broken.json'), '{')
    writeFileSync(join(dir, 'memo.txt'), 'x')

    expect(listBundledPresets('rules', dir).map((p) => [p.id, p.preset.name])).toEqual([['a.json', 'A']])
    expect(listBundledPresets('rules', join(dir, 'none'))).toEqual([])
    rmSync(dir, { recursive: true, force: true })
  })

  it.each(['rules', 'podcasts'] as const)('同梱している %s のプリセットは読み込める', (kind) => {
    expect(listBundledPresets(kind).map((p) => p.id)).toContain('hinatazaka.json')
  })
})
