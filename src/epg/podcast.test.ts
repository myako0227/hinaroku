import { describe, expect, it } from 'vitest'
import { parseItunesDuration, parsePodcastFeed, pubDateToStamp, resolveFeedId } from './podcast'
import type { PodcastFeed } from '../lib/types'

const feed: PodcastFeed = { id: '', name: '', url: 'https://feeds.example.com/show' }

// HTML を含む本文は実フィード同様 CDATA で内包する（そうでないと XML パーサが子要素として解釈する）。
const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>サンプルキャスト</title>
    <item>
      <title>第10回 ゲスト大島由香里</title>
      <guid isPermaLink="false">ep-0010</guid>
      <pubDate>Wed, 08 Jul 2026 05:00:00 +0900</pubDate>
      <itunes:author>サンプル制作</itunes:author>
      <itunes:duration>1:02:03</itunes:duration>
      <description><![CDATA[<p>今回のゲストは大島由香里さん</p>]]></description>
      <content:encoded><![CDATA[<b>詳細情報</b>あり]]></content:encoded>
      <enclosure url="https://cdn.example.com/audio/ep0010.mp3" type="audio/mpeg" length="12345"/>
    </item>
  </channel>
</rss>`

const ATOM_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom番組</title>
  <entry>
    <title>EP2 特集回</title>
    <id>urn:uuid:0001</id>
    <published>2026-07-01T12:30:00Z</published>
    <author><name>山田太郎</name></author>
    <summary>要約テキスト</summary>
    <content type="html"><![CDATA[<p>本文</p>]]></content>
    <link rel="alternate" href="https://example.com/ep2"/>
    <link rel="enclosure" type="audio/mpeg" href="https://cdn.example.com/atom/ep2.m4a"/>
  </entry>
</feed>`

/** テスト実行機の TZ に依存せず「同一instantのローカル整形」を期待値にする。 */
function localStamp(iso: string): string {
  const d = new Date(iso)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

describe('parsePodcastFeed — RSS 2.0', () => {
  it('item を Program(podcast) に変換する', () => {
    const programs = parsePodcastFeed(RSS_FIXTURE, feed)
    expect(programs).toHaveLength(1)
    const p = programs[0]
    expect(p.source).toBe('podcast')
    expect(p.stationId).toBe('feeds-example-com-show')
    expect(p.stationName).toBe('サンプルキャスト')
    expect(p.programId).toBe('ep-0010')
    expect(p.title).toBe('第10回 ゲスト大島由香里')
    expect(p.performersText).toBe('サンプル制作')
    expect(p.durationSec).toBe(3723)
    expect(p.url).toBe('https://cdn.example.com/audio/ep0010.mp3')
    expect(p.ft).toBe(localStamp('2026-07-08T05:00:00+09:00'))
  })

  it('description / content:encoded の HTML を除去してプレーンテキストにする', () => {
    const p = parsePodcastFeed(RSS_FIXTURE, feed)[0]
    expect(p.description).toBe('今回のゲストは大島由香里さん')
    expect(p.description).not.toMatch(/<[^>]+>/)
    expect(p.info).toContain('詳細情報')
    expect(p.info).not.toMatch(/<[^>]+>/)
  })

  it('name 明示があれば channel タイトルより優先する', () => {
    const programs = parsePodcastFeed(RSS_FIXTURE, { ...feed, name: '表示名' })
    expect(programs[0].stationName).toBe('表示名')
  })
})

describe('parsePodcastFeed — Atom', () => {
  it('entry を Program(podcast) に変換し、link[rel=enclosure] を音声URLに使う', () => {
    const programs = parsePodcastFeed(ATOM_FIXTURE, feed)
    expect(programs).toHaveLength(1)
    const p = programs[0]
    expect(p.source).toBe('podcast')
    expect(p.programId).toBe('urn:uuid:0001')
    expect(p.title).toBe('EP2 特集回')
    expect(p.performersText).toBe('山田太郎')
    expect(p.description).toBe('要約テキスト')
    expect(p.info).toBe('本文')
    expect(p.url).toBe('https://cdn.example.com/atom/ep2.m4a')
    expect(p.ft).toBe(localStamp('2026-07-01T12:30:00Z'))
  })
})

describe('parsePodcastFeed — その他', () => {
  it('RSS でも Atom でもない XML は空配列', () => {
    expect(parsePodcastFeed('<?xml version="1.0"?><foo/>', feed)).toEqual([])
  })
  it('item が無い channel は空配列', () => {
    expect(parsePodcastFeed('<rss><channel><title>x</title></channel></rss>', feed)).toEqual([])
  })
})

describe('resolveFeedId', () => {
  it('id 明示があれば trim して使う', () => {
    expect(resolveFeedId({ ...feed, id: '  my-show  ' })).toBe('my-show')
  })
  it('id 未指定なら URL の host+path をスラグ化する', () => {
    expect(resolveFeedId({ ...feed, url: 'https://anchor.fm/s/abc/podcast/rss' })).toBe('anchor-fm-s-abc-podcast-rss')
  })
})

describe('pubDateToStamp', () => {
  it('RFC822 も ISO8601 も同一instantとして解釈する', () => {
    const expected = localStamp('2026-07-08T05:00:00+09:00')
    expect(pubDateToStamp('Wed, 08 Jul 2026 05:00:00 +0900')).toBe(expected)
    expect(pubDateToStamp('2026-07-08T05:00:00+09:00')).toBe(expected)
  })
  it('解釈不能なら空文字', () => {
    expect(pubDateToStamp('')).toBe('')
    expect(pubDateToStamp('not a date')).toBe('')
  })
})

describe('parseItunesDuration', () => {
  it('秒数 / H:MM:SS / MM:SS を秒に変換する', () => {
    expect(parseItunesDuration('3600')).toBe(3600)
    expect(parseItunesDuration('1:02:03')).toBe(3723)
    expect(parseItunesDuration('02:30')).toBe(150)
  })
  it('空・不正は 0', () => {
    expect(parseItunesDuration('')).toBe(0)
    expect(parseItunesDuration('abc')).toBe(0)
  })
})

// 実フィードは通常10〜50話。fast-xml-parser は要素1件なら単一オブジェクト、2件以上で配列を返すため、
// 複数要素（asArray の配列そのまま分岐・.map の複数変換）を明示的に検証する。
const RSS_MULTI = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>C</title>
  <item><title>A</title><guid>g1</guid><pubDate>Wed, 08 Jul 2026 05:00:00 +0900</pubDate>
    <enclosure url="https://cdn.example.com/a.mp3" type="audio/mpeg"/></item>
  <item><title>B</title><guid>g2</guid><pubDate>Thu, 09 Jul 2026 05:00:00 +0900</pubDate>
    <enclosure url="https://cdn.example.com/b.mp3" type="audio/mpeg"/></item>
</channel></rss>`

const ATOM_MULTI = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>F</title>
  <entry><title>A</title><id>u1</id><published>2026-07-01T00:00:00Z</published>
    <link rel="enclosure" href="https://cdn.example.com/a.m4a"/></entry>
  <entry><title>B</title><id>u2</id><published>2026-07-02T00:00:00Z</published>
    <link rel="enclosure" href="https://cdn.example.com/b.m4a"/></entry>
</feed>`

describe('parsePodcastFeed — 複数要素', () => {
  it('RSS の複数 item を独立に変換する', () => {
    const programs = parsePodcastFeed(RSS_MULTI, feed)
    expect(programs).toHaveLength(2)
    expect(programs.map((p) => p.programId)).toEqual(['g1', 'g2'])
    expect(programs.map((p) => p.url)).toEqual(['https://cdn.example.com/a.mp3', 'https://cdn.example.com/b.mp3'])
  })
  it('Atom の複数 entry を独立に変換する', () => {
    const programs = parsePodcastFeed(ATOM_MULTI, feed)
    expect(programs).toHaveLength(2)
    expect(programs.map((p) => p.programId)).toEqual(['u1', 'u2'])
    expect(programs.map((p) => p.url)).toEqual(['https://cdn.example.com/a.m4a', 'https://cdn.example.com/b.m4a'])
  })
})

/** enclosure/link を差し替えて1 item の RSS を作る。 */
function rssItem(inner: string): string {
  return `<rss version="2.0"><channel><title>C</title><item><title>t</title><guid>g</guid>${inner}</item></channel></rss>`
}

describe('parsePodcastFeed — enclosure 解決', () => {
  it('enclosure 無し + media:content 有りなら media の URL を使う', () => {
    const xml = rssItem('<media:content url="https://cdn.example.com/m.mp3" type="audio/mpeg"/>')
    expect(parsePodcastFeed(xml, feed)[0].url).toBe('https://cdn.example.com/m.mp3')
  })
  it('type 属性なし enclosure でもその URL を採用する', () => {
    const xml = rssItem('<enclosure url="https://cdn.example.com/n.aac"/>')
    expect(parsePodcastFeed(xml, feed)[0].url).toBe('https://cdn.example.com/n.aac')
  })
  it('enclosure も media:content も無ければ url は undefined', () => {
    expect(parsePodcastFeed(rssItem(''), feed)[0].url).toBeUndefined()
  })
  it('Atom で rel=enclosure が無ければ url は undefined', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>t</title><id>i</id><link rel="alternate" href="https://x/p"/></entry></feed>`
    expect(parsePodcastFeed(xml, feed)[0].url).toBeUndefined()
  })
})

describe('parsePodcastFeed — Atom 日付フォールバック', () => {
  it('published が無ければ updated から ft を作る', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>t</title><id>i</id><updated>2026-07-02T00:00:00Z</updated></entry></feed>`
    expect(parsePodcastFeed(xml, feed)[0].ft).toBe(localStamp('2026-07-02T00:00:00Z'))
  })
})

describe('数値文字参照', () => {
  it('番組名・回の題名・音声 URL の数値文字参照を元に戻す', () => {
    const xml = `<rss><channel><title>A&#43;</title><item><title>&#43;Smile</title>
<enclosure url="https://example.com/a.mp3?x=1&#38;y=2" type="audio/mpeg"/></item></channel></rss>`

    expect(parsePodcastFeed(xml, feed)[0]).toMatchObject({
      stationName: 'A+',
      title: '+Smile',
      url: 'https://example.com/a.mp3?x=1&y=2',
    })
  })
})
