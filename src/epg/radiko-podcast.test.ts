import { describe, expect, it } from 'vitest'
import { annexEpisodeToProgram, radikoPodcastChannelId } from './radiko-podcast'
import { dateToStamp } from './podcast'
import type { PodcastFeed } from '../lib/types'
import type { AnnexEpisode } from '../lib/radiko-annex'

const CH = 'c6ef1c75-a12c-41f2-9d30-e358de94438a'
const feed: PodcastFeed = { id: '', name: '', url: `https://radiko.jp/podcast/channels/${CH}` }

const ep: AnnexEpisode = {
  id: 'ep-223',
  title: '#223 楽屋を出るのが遅いメンバーは？',
  description: '<p>本文A</p>\n<p>続き</p>',
  url: 'https://audio.sonicbowl.cloud/audio/episode/ep-223.mp3',
  startSeconds: 1783047000,
  durationSec: 2033,
  channelTitle: 'ほっとひといき',
  author: 'TOKYO FM',
}

describe('radikoPodcastChannelId', () => {
  it('radiko ポッドキャストのチャンネルURLから channelId を取る', () => {
    expect(radikoPodcastChannelId(`https://radiko.jp/podcast/channels/${CH}`)).toBe(CH)
  })
  it('radiko ポッドキャスト以外の URL は null', () => {
    expect(radikoPodcastChannelId('https://example.com/feed.xml')).toBeNull()
    expect(radikoPodcastChannelId('https://radiko.jp/#!/live/TBS')).toBeNull()
  })
})

describe('annexEpisodeToProgram', () => {
  it('AnnexEpisode を Program(podcast) に変換する', () => {
    const p = annexEpisodeToProgram(ep, feed, CH)
    expect(p.source).toBe('podcast')
    expect(p.stationId).toBe(CH)
    expect(p.stationName).toBe('ほっとひといき')
    expect(p.performersText).toBe('TOKYO FM')
    expect(p.programId).toBe('ep-223')
    expect(p.title).toBe('#223 楽屋を出るのが遅いメンバーは？')
    expect(p.url).toBe('https://audio.sonicbowl.cloud/audio/episode/ep-223.mp3')
    expect(p.durationSec).toBe(2033)
    expect(p.description).toBe('本文A\n続き') // HTML 除去
    expect(p.ft).toBe(dateToStamp(new Date(1783047000 * 1000)))
  })

  it('name 明示があればチャンネルタイトルより優先する', () => {
    expect(annexEpisodeToProgram(ep, { ...feed, name: '表示名' }, CH).stationName).toBe('表示名')
  })
})
