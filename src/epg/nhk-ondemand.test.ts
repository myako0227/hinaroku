import { describe, expect, it } from 'vitest'
import { channelNames, parseNewArrivals, parseOndemandSeries } from './nhk-ondemand'

describe('parseNewArrivals', () => {
  it('番組×局 ID で重複を除き、最新の放送開始順に並べる', () => {
    const json = {
      corners: [
        {
          title: '古い回の番組',
          series_site_id: 'AAA111',
          corner_site_id: '01',
          radio_broadcast: 'R1',
          onair_date: '2026年11月28日(土)放送',
          started_at: '2026-11-28T10:00:00+09:00',
          thumbnail_url: 'https://img.example/a.jpg',
        },
        {
          title: '  新しい回の番組  ',
          series_site_id: 'BBB222',
          corner_site_id: '01',
          radio_broadcast: 'FM',
          onair_date: '2026年11月29日(日)放送',
          started_at: '2026-11-29T21:00:00+09:00',
          thumbnail_url: '',
        },
        // 同じ番組の別の回（新しい方を代表にする）
        {
          title: '古い回の番組',
          series_site_id: 'AAA111',
          corner_site_id: '01',
          radio_broadcast: 'R1',
          onair_date: '2026年11月29日(日)放送',
          started_at: '2026-11-29T08:00:00+09:00',
          thumbnail_url: '',
        },
        // 局 ID（corner_site_id）が違えば別番組
        {
          title: '別コーナー',
          series_site_id: 'AAA111',
          corner_site_id: '02',
          started_at: '2026-11-01T00:00:00+09:00',
        },
        // ID が欠けたものは落とす
        { title: '壊れたデータ', series_site_id: '', corner_site_id: '01' },
      ],
    }
    const list = parseNewArrivals(json)
    expect(list.map((p) => `${p.seriesSiteId}_${p.cornerSiteId}`)).toEqual(['BBB222_01', 'AAA111_01', 'AAA111_02'])
    expect(list[0]).toMatchObject({ title: '新しい回の番組', radioBroadcast: 'FM' })
    // 同じ番組は新しい方の放送日を採る
    expect(list[1].onairDate).toBe('2026年11月29日(日)放送')
  })

  it('corners が無くても壊れない', () => {
    expect(parseNewArrivals({})).toEqual([])
  })
})

describe('parseOndemandSeries', () => {
  it('episodes を正規化し、stream_url の無い回（配信前/終了）は落とす', () => {
    // 実 API のフィールド名に準拠したフィクスチャ
    const json = {
      title: 'アニソン・アカデミー',
      series_description: '説明',
      episodes: [
        {
          id: 4322798,
          program_title: '名脇役が光る!キャラソン',
          program_sub_title: '副題',
          onair_date: '7月11日(土)午後2:00放送',
          closed_at: '2026年7月18日(土)午後4:00配信終了',
          stream_url: 'https://vod-stream.nhk.jp/radioondemand/r/Q3PKWJX562/s/stream/index.m3u8',
        },
        { id: 1, program_title: '配信前の回', stream_url: '' },
      ],
    }
    const s = parseOndemandSeries(json)
    expect(s.title).toBe('アニソン・アカデミー')
    expect(s.episodes).toHaveLength(1)
    expect(s.episodes[0]).toMatchObject({
      id: '4322798',
      title: '名脇役が光る!キャラソン',
      onairDate: '7月11日(土)午後2:00放送',
      closedAt: '2026年7月18日(土)午後4:00配信終了',
      streamUrl: 'https://vod-stream.nhk.jp/radioondemand/r/Q3PKWJX562/s/stream/index.m3u8',
    })
  })

  it('episodes 無しでも壊れない', () => {
    expect(parseOndemandSeries({}).episodes).toEqual([])
  })
})

describe('channelNames', () => {
  it('コードを放送局名にする', () => {
    expect(channelNames('R1,FM')).toBe('NHK AM・NHK FM')
    expect(channelNames('')).toBe('')
  })
})
