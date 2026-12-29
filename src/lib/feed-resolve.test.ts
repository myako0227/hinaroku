import { describe, expect, it } from 'vitest'
import {
  applePodcastId,
  extractAppleFeedUrl,
  extractMegaphoneFeedUrl,
  extractNipponRssUrl,
  isNipponPodcastPage,
  isTfmPodcastPage,
  resolveFeedUrl,
} from './feed-resolve'

describe('isNipponPodcastPage', () => {
  it('podcast.1242.com の番組ページ（slug 付き）だけ true', () => {
    expect(isNipponPodcastPage('https://podcast.1242.com/konoka/')).toBe(true)
    expect(isNipponPodcastPage('https://podcast.1242.com/asr')).toBe(true)
    // ルート直下は番組ページではない
    expect(isNipponPodcastPage('https://podcast.1242.com/')).toBe(false)
    // 別ホスト・別フィードは対象外（＝素通し）
    expect(isNipponPodcastPage('https://www.omnycontent.com/d/playlist/x/podcast.rss')).toBe(false)
    expect(isNipponPodcastPage('https://radiko.jp/podcast/channels/abc')).toBe(false)
    expect(isNipponPodcastPage('not a url')).toBe(false)
  })
})

describe('extractNipponRssUrl', () => {
  const html = (rss: string) =>
    `<script>var myAjaxObject={"ajaxurl":"https:\\/\\/podcast.1242.com\\/wp-admin\\/admin-ajax.php","rssfeed":"${rss}"};</script>`

  it('myAjaxObject.rssfeed の Omny RSS を \\/ 復元して取り出す', () => {
    const escaped = 'https:\\/\\/www.omnycontent.com\\/d\\/playlist\\/aaa\\/bbb\\/ccc\\/podcast.rss'
    expect(extractNipponRssUrl(html(escaped))).toBe('https://www.omnycontent.com/d/playlist/aaa/bbb/ccc/podcast.rss')
  })

  it('omnycontent 以外・.rss でない・rssfeed 無しは null', () => {
    expect(extractNipponRssUrl(html('https:\\/\\/evil.example.com\\/podcast.rss'))).toBeNull()
    expect(extractNipponRssUrl(html('https:\\/\\/www.omnycontent.com\\/d\\/playlist\\/index.html'))).toBeNull()
    expect(extractNipponRssUrl('<html>no ajax object</html>')).toBeNull()
  })
})

describe('resolveFeedUrl', () => {
  it('番組ページはページを取得して Omny RSS を返す', async () => {
    const page =
      '<script>var myAjaxObject={"rssfeed":"https:\\/\\/www.omnycontent.com\\/d\\/playlist\\/x\\/y\\/z\\/podcast.rss"};</script>'
    const url = await resolveFeedUrl('https://podcast.1242.com/konoka/', async () => page)
    expect(url).toBe('https://www.omnycontent.com/d/playlist/x/y/z/podcast.rss')
  })

  it('番組ページ以外は fetch せずそのまま（trim のみ）返す', async () => {
    let fetched = false
    const rss = 'https://www.omnycontent.com/d/playlist/x/y/z/podcast.rss'
    const out = await resolveFeedUrl(`  ${rss}  `, async () => {
      fetched = true
      return ''
    })
    expect(out).toBe(rss)
    expect(fetched).toBe(false)
  })

  it('RSS が見つからない番組ページはエラー', async () => {
    await expect(resolveFeedUrl('https://podcast.1242.com/konoka/', async () => '<html></html>')).rejects.toThrow(
      /公開 RSS/,
    )
  })

  it('TOKYO FM の番組ページは Megaphone 公開RSS を返す（www 有無どちらも）', async () => {
    const page = '<html><body>…<a href="https://feeds.megaphone.fm/TFM2575342966">rss</a></body></html>'
    expect(await resolveFeedUrl('https://www.tfm.co.jp/podcast/yokei', async () => page)).toBe(
      'https://feeds.megaphone.fm/TFM2575342966',
    )
    expect(await resolveFeedUrl('https://tfm.co.jp/podcast/hitoiki', async () => page)).toBe(
      'https://feeds.megaphone.fm/TFM2575342966',
    )
  })

  it('Apple Podcasts の視聴ページは iTunes Lookup の feedUrl を返す', async () => {
    const lookup = JSON.stringify({
      resultCount: 1,
      results: [{ feedUrl: 'https://feeds.megaphone.fm/TBS8751451630' }],
    })
    let requested = ''
    const url = await resolveFeedUrl(
      'https://podcasts.apple.com/us/podcast/%E4%BD%90%E5%80%89%E7%B6%BE%E9%9F%B3/id1805148541',
      async (u) => {
        requested = u
        return lookup
      },
    )
    expect(url).toBe('https://feeds.megaphone.fm/TBS8751451630')
    // 入力の視聴ページではなく Lookup API を叩いている
    expect(requested).toBe('https://itunes.apple.com/lookup?id=1805148541')
  })

  it('Apple Podcasts で feedUrl が無ければエラー', async () => {
    await expect(
      resolveFeedUrl('https://podcasts.apple.com/jp/podcast/x/id999', async () =>
        JSON.stringify({ resultCount: 0, results: [] }),
      ),
    ).rejects.toThrow(/配信フィード/)
  })
})

describe('applePodcastId / extractAppleFeedUrl', () => {
  it('podcasts.apple.com の id<数字> を取り出す（ロケール接頭辞・?i= を問わない）', () => {
    expect(applePodcastId('https://podcasts.apple.com/us/podcast/name/id1805148541')).toBe('1805148541')
    expect(applePodcastId('https://podcasts.apple.com/jp/podcast/name/id123?i=1000700000000')).toBe('123')
    expect(applePodcastId('https://feeds.megaphone.fm/x')).toBeNull()
    expect(applePodcastId('not a url')).toBeNull()
  })
  it('Lookup JSON の results[0].feedUrl を取り出す（空・欠落・非JSON は null）', () => {
    expect(extractAppleFeedUrl(JSON.stringify({ results: [{ feedUrl: 'https://feeds.megaphone.fm/TBS1' }] }))).toBe(
      'https://feeds.megaphone.fm/TBS1',
    )
    expect(extractAppleFeedUrl(JSON.stringify({ results: [{ feedUrl: '' }] }))).toBeNull()
    expect(extractAppleFeedUrl(JSON.stringify({ results: [] }))).toBeNull()
    expect(extractAppleFeedUrl('<html>not json</html>')).toBeNull()
  })
})

describe('isTfmPodcastPage / extractMegaphoneFeedUrl', () => {
  it('tfm.co.jp/podcast/<slug> だけ true', () => {
    expect(isTfmPodcastPage('https://www.tfm.co.jp/podcast/yokei')).toBe(true)
    expect(isTfmPodcastPage('https://tfm.co.jp/podcast/hitoiki')).toBe(true)
    expect(isTfmPodcastPage('https://www.tfm.co.jp/')).toBe(false)
    expect(isTfmPodcastPage('https://example.com/podcast/x')).toBe(false)
  })
  it('HTML から feeds.megaphone.fm/<slug> の絶対URLを取り出す', () => {
    expect(extractMegaphoneFeedUrl('x feeds.megaphone.fm/TFM1718173993 y')).toBe(
      'https://feeds.megaphone.fm/TFM1718173993',
    )
    expect(extractMegaphoneFeedUrl('<html>no feed</html>')).toBeNull()
  })
})
