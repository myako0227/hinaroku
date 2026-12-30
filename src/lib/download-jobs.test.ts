import { describe, expect, it, vi } from 'vitest'
import { addPodcast, openDb } from './db'
import { executeDownloadJob, podcastProgress } from './download-jobs'
import { downloadEpisodes } from './podcasts'

vi.mock('./config', () => ({ loadConfig: () => ({ output_dir: 'recordings' }) }))
vi.mock('./podcasts', () => ({ downloadEpisodes: vi.fn(), feedFromRow: vi.fn() }))

describe('podcastProgress', () => {
  it('受信した割合も進捗に数える', () => {
    const ev = { index: 2, total: 3, title: 'b' }
    expect(podcastProgress({ ...ev, done: 50, bytesTotal: 200 })).toEqual({ done: 125, total: 300 })
    expect(podcastProgress({ ...ev, done: 50, bytesTotal: 0 })).toEqual({ done: 100, total: 300 })
    expect(podcastProgress({ ...ev, status: 'downloaded' })).toEqual({ done: 200, total: 300 })
  })
})

describe('executeDownloadJob（podcast）', () => {
  it('回の合間にキャンセルされて残りがあれば、完了にしない', async () => {
    const db = openDb(':memory:')
    const podcastId = addPodcast(db, 'https://example.com/feed.xml').id
    const ac = new AbortController()
    vi.mocked(downloadEpisodes).mockImplementation(async () => {
      ac.abort()
      return { downloaded: 1, skipped: 0, failed: 0 }
    })
    const ctx = { db, onProgress: () => {}, signal: ac.signal }

    await expect(executeDownloadJob('podcast', { podcastId, guids: ['a', 'b'] }, ctx)).rejects.toThrow('キャンセル')
    db.close()
  })
})
