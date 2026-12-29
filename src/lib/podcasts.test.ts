import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isRecorded, listRecordedPrograms, openDb } from './db'
import { downloadEpisodes } from './podcasts'
import type { DownloadEpisode } from '../downloader'
import type { PodcastFeed, Program } from './types'

const feed: PodcastFeed = { id: '', name: 'My Show', url: 'https://example.com/feed.xml' }

function ep(over: Partial<Program>): Program {
  return {
    source: 'podcast',
    stationId: 'my-show',
    stationName: 'My Show',
    areaId: '',
    programId: 'ep-1',
    ft: '20260708050000',
    to: '',
    durationSec: 100,
    title: 'エピソード1',
    performersText: '',
    description: '',
    info: '',
    performers: [],
    url: 'https://cdn.example.com/ep1.mp3',
    ...over,
  }
}

describe('downloadEpisodes', () => {
  const episodes = [
    ep({ programId: 'ep-1', title: 'A', url: 'https://cdn/a.mp3' }),
    ep({ programId: 'ep-2', title: 'B', url: 'https://cdn/b.mp3' }),
    ep({ programId: 'ep-3', title: 'C', url: '' }), // enclosure 無し
  ]
  const fetchEpisodes = async (): Promise<Program[]> => episodes

  it('選択した guid だけを DL し、recorded に記録・重複防止する', async () => {
    const db = openDb(':memory:')
    const outDir = mkdtempSync(join(tmpdir(), 'hinaroku-test-'))
    let calls = 0
    const download: DownloadEpisode = async (p) => {
      calls++
      const path = join(outDir, `${p.title}.mp3`)
      writeFileSync(path, 'x') // 実ファイルを作る（スキップ判定は実ファイルの存在を見るため）
      return path
    }
    const first = await downloadEpisodes(db, feed, ['ep-1', 'ep-2'], outDir, { fetchEpisodes, download })
    expect(first).toEqual({ downloaded: 2, skipped: 0, failed: 0 })
    expect(calls).toBe(2)
    expect(isRecorded(db, 'podcast', 'ep-1')).toBe(true)
    expect(isRecorded(db, 'podcast', 'ep-2')).toBe(true)
    expect(isRecorded(db, 'podcast', 'ep-3')).toBe(false) // 非選択

    // 再選択しても既 DL（実ファイルあり）はスキップ
    const second = await downloadEpisodes(db, feed, ['ep-1', 'ep-2'], outDir, { fetchEpisodes, download })
    expect(second).toEqual({ downloaded: 0, skipped: 2, failed: 0 })
    expect(calls).toBe(2)
    expect(listRecordedPrograms(db)).toHaveLength(2)
    rmSync(outDir, { recursive: true, force: true })
    db.close()
  })

  it('DL済でも実ファイルが消えていれば再DL し、記録を新パスに差し替える', async () => {
    const db = openDb(':memory:')
    const outDir = mkdtempSync(join(tmpdir(), 'hinaroku-test-'))
    let calls = 0
    const download: DownloadEpisode = async (p) => {
      calls++
      const path = join(outDir, `${p.title}-${calls}.mp3`)
      writeFileSync(path, 'x')
      return path
    }
    // 1回目: DL して記録
    await downloadEpisodes(db, feed, ['ep-1'], outDir, { fetchEpisodes, download })
    expect(calls).toBe(1)
    const recorded1 = listRecordedPrograms(db).find((r) => r.program_key === 'ep-1')
    expect(recorded1).toBeDefined()

    // 保存先の実ファイルを消す（フォルダ削除・移動での実体消失を再現）
    rmSync(recorded1!.file_path)

    // 2回目: 実ファイルが無いので再DL され、記録は1件のまま新パスに差し替わる
    const result = await downloadEpisodes(db, feed, ['ep-1'], outDir, { fetchEpisodes, download })
    expect(result).toEqual({ downloaded: 1, skipped: 0, failed: 0 })
    expect(calls).toBe(2)
    const recorded2 = listRecordedPrograms(db).filter((r) => r.program_key === 'ep-1')
    expect(recorded2).toHaveLength(1)
    expect(existsSync(recorded2[0].file_path)).toBe(true)
    rmSync(outDir, { recursive: true, force: true })
    db.close()
  })

  it('enclosure 無しの回はスキップ', async () => {
    const db = openDb(':memory:')
    const download: DownloadEpisode = async () => '/out/x.mp3'
    const result = await downloadEpisodes(db, feed, ['ep-3'], '/out', { fetchEpisodes, download })
    expect(result).toEqual({ downloaded: 0, skipped: 1, failed: 0 })
    db.close()
  })

  it('DL 例外は failed', async () => {
    const db = openDb(':memory:')
    const download: DownloadEpisode = async () => {
      throw new Error('network down')
    }
    const result = await downloadEpisodes(db, feed, ['ep-1'], '/out', { fetchEpisodes, download })
    expect(result).toEqual({ downloaded: 0, skipped: 0, failed: 1, reason: 'network down' })
    db.close()
  })

  it('GUID 無し RSS でも programKey(=url) で突き合わせ、選んだ回だけ DL する', async () => {
    const db = openDb(':memory:')
    // programId 空（<guid> 無し RSS）だが url は別々。programId 直比較だと両方 DL されてしまう回帰ケース。
    const noGuid = [
      ep({ programId: '', url: 'https://cdn/a.mp3', title: 'A' }),
      ep({ programId: '', url: 'https://cdn/b.mp3', title: 'B' }),
    ]
    const downloaded: string[] = []
    const download: DownloadEpisode = async (p) => {
      downloaded.push(p.url)
      return '/out/x.mp3'
    }
    const result = await downloadEpisodes(db, feed, ['https://cdn/a.mp3'], '/out', {
      fetchEpisodes: async () => noGuid,
      download,
    })
    expect(result).toEqual({ downloaded: 1, skipped: 0, failed: 0 })
    expect(downloaded).toEqual(['https://cdn/a.mp3'])
    db.close()
  })
})
