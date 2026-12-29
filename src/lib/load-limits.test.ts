import { describe, expect, it } from 'vitest'
import { downloadPodcastEpisode, podcastFileName } from '../downloader'
import { claimReservation, listReservations, openDb, renameReservationKeyword, upsertReservation, type DB } from './db'
import { formatPeriod } from './format'

const NOW = new Date(2026, 11, 28, 22, 0)

function add(db: DB, title: string, ft: string, toTime: string): number {
  upsertReservation(db, {
    source: 'radiko',
    stationId: 'TBS',
    stationName: 'TBSラジオ',
    areaId: 'JP13',
    programId: title,
    title,
    ft,
    toTime,
    url: '',
    matchedKeyword: '旧',
    matchedField: 'title',
  })
  return listReservations(db).find((r) => r.title === title)!.id
}

describe('claimReservation の同時数', () => {
  it('放送後の録音は 2 件まで。ライブ録音は待たせず、1 時間たった確保は数えない', () => {
    const db = openDb(':memory:')
    const [a, b, c] = ['a', 'b', 'c'].map((t) => add(db, t, '20261228200000', '20261228210000'))
    const live = add(db, 'live', '20261228213000', '20261228230000')
    expect(claimReservation(db, a, NOW)).toBe(true)
    expect(claimReservation(db, b, NOW)).toBe(true)
    expect(claimReservation(db, c, NOW)).toBe(false)
    expect(claimReservation(db, live, NOW)).toBe(true)
    expect(claimReservation(db, c, new Date(NOW.getTime() + 3_600_001))).toBe(true)
  })
})

describe('renameReservationKeyword', () => {
  it('予約のキーワードを新しい文言に引き継ぐ', () => {
    const db = openDb(':memory:')
    add(db, 'a', '20261229200000', '20261229210000')
    renameReservationKeyword(db, '旧', '新')
    expect(listReservations(db)[0].matched_keyword).toBe('新')
  })
})

describe('podcastFileName の拡張子', () => {
  const name = (url: string) => podcastFileName({ url, outputDir: '.', feedId: 'f', ft: '', title: 't' })
  it('音声・動画以外の拡張子は .mp3 にする', () => {
    expect(name('https://example.com/a.exe')).toMatch(/\.mp3$/)
    expect(name('https://example.com/a.M4A?x=1')).toMatch(/\.m4a$/)
  })
})

describe('downloadPodcastEpisode', () => {
  it('実行できるファイルを指す URL は、取得せずに断る', async () => {
    for (const url of ['https://example.com/a.exe', 'https://example.com/a.BAT?x=1', 'https://example.com/a%2Eexe.']) {
      await expect(downloadPodcastEpisode({ url, outputDir: '.', feedId: 'f', ft: '', title: 't' })).rejects.toThrow(
        '実行できるファイル',
      )
    }
  })
})

describe('formatPeriod', () => {
  it('日付・曜日・時刻を 1 つの形で出し、別の年は年を付ける', () => {
    expect(formatPeriod('20261228210000', '20261228220000', NOW)).toBe('12/28(月) 21:00–22:00')
    expect(formatPeriod('20251228210000', '', NOW)).toBe('2025/12/28(日) 21:00')
  })
})
