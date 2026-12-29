import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipToPath, podcastFileName } from './downloader'
import { parseOndemandSeries } from './epg/nhk-ondemand'

describe('保存先', () => {
  it('フォルダと合わせて長くなりすぎる名前は縮める', () => {
    const dir = resolve('recordings', 'ポッドキャスト', 'あ'.repeat(80))
    const name = podcastFileName({
      url: 'https://x/a.mp3',
      outputDir: dir,
      feedId: '1',
      ft: '',
      title: 'い'.repeat(300),
    })
    expect(resolve(dir, name).length).toBeLessThanOrEqual(250)
    expect(clipToPath(dir, '短い名前')).toBe('短い名前')
  })

  it('聴き逃しの放送局と放送開始を読む', () => {
    const series = parseOndemandSeries({
      radio_broadcast: 'R1',
      episodes: [{ id: 1, stream_url: 'u', aa_contents_id: '[radio]vod;t;r1,130;1;2026-12-27T23:05:00+09:00' }],
    })
    expect(series.stationName).toBe('NHK AM')
    expect(series.episodes[0].broadcastAt).toBe('20261227230500')
  })
})
