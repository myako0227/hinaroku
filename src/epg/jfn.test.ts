import { describe, expect, it } from 'vitest'
import {
  extractVoiceCodes,
  extractVoiceEpisode,
  fetchJfnEpisodes,
  isJfnProgramUrl,
  jfnProgramId,
  lastVoicePage,
} from './jfn'

describe('isJfnProgramUrl / jfnProgramId', () => {
  it('jfn-pods.com/program/<数字> を番組URLと判定し ID を取り出す', () => {
    expect(isJfnProgramUrl('https://jfn-pods.com/program/300011583')).toBe(true)
    expect(isJfnProgramUrl('https://jfn-pods.com/program/40288/voice/AbcdEfghij')).toBe(true)
    expect(jfnProgramId('https://jfn-pods.com/program/300011583')).toBe('300011583')
    expect(jfnProgramId('https://jfn-pods.com/program/40288/voice/AbcdEfghij')).toBe('40288')
  })
  it('番組以外・別ホスト・不正URLは false / null', () => {
    expect(isJfnProgramUrl('https://jfn-pods.com/personality/10677')).toBe(false)
    expect(isJfnProgramUrl('https://example.com/program/1')).toBe(false)
    expect(jfnProgramId('https://jfn-pods.com/news/')).toBeNull()
    expect(jfnProgramId('not a url')).toBeNull()
  })
})

describe('extractVoiceCodes / lastVoicePage', () => {
  const listHtml = `
    <a href="/program/40288/voice/FTxpgRiO3I">1</a>
    <a href="/program/40288/voice/j5d0QwUIlD">2</a>
    <a href="/program/40288/voice/FTxpgRiO3I">重複</a>
    <a href="/program/99999/voice/OTHERPROG0">別番組</a>
    <a href="/program/40288/voice?page=2">次</a>
    <a href="/program/40288/voice?page=3">末</a>`
  it('対象番組の voice コードを出現順・重複排除で取り出す（別番組は無視）', () => {
    expect(extractVoiceCodes(listHtml, '40288')).toEqual(['FTxpgRiO3I', 'j5d0QwUIlD'])
  })
  it('?page=N の最大値を最終ページとする（無ければ 1）', () => {
    expect(lastVoicePage(listHtml)).toBe(3)
    expect(lastVoicePage('<a href="/program/40288/voice">1ページのみ</a>')).toBe(1)
  })
})

describe('extractVoiceEpisode', () => {
  // AuDee: 音源は PodcastEpisode、配信日は Article ノードにある（PodcastEpisode に日付が無い）
  const audeeHtml = `
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'Article',
      datePublished: '2018-08-28T01:00:00+00:00',
      dateModified: '2026-03-16T02:54:48+00:00',
    })}</script>
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'PodcastEpisode',
      name: 'サンプル番組 第4回',
      associatedMedia: { '@type': 'AudioObject', contentUrl: 'https://cf.audee.jp/episode/40288/v4/x.mp3' },
      partOfSeries: { '@type': 'PodcastSeries', name: 'サンプル番組' },
      description: '<p>最終回です</p>',
    })}</script>`

  it('PodcastEpisode の音源/題名/シリーズ名と、Article の datePublished を補完して返す', () => {
    const ep = extractVoiceEpisode(audeeHtml)
    expect(ep).not.toBeNull()
    expect(ep?.contentUrl).toBe('https://cf.audee.jp/episode/40288/v4/x.mp3')
    expect(ep?.title).toBe('サンプル番組 第4回')
    expect(ep?.seriesName).toBe('サンプル番組')
    expect(ep?.datePublished).toBe('2018-08-28T01:00:00+00:00') // Article から補完
  })

  it('PodcastEpisode 自身に datePublished があればそれを優先', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@type': 'PodcastEpisode',
      name: 'ep',
      datePublished: '2026-07-06T17:00:00+00:00',
      associatedMedia: { contentUrl: 'https://traffic.megaphone.fm/JPFMN1.mp3' },
    })}</script>`
    expect(extractVoiceEpisode(html)?.datePublished).toBe('2026-07-06T17:00:00+00:00')
  })

  it('contentUrl が無い / PodcastEpisode が無い / 壊れたJSON は null', () => {
    expect(extractVoiceEpisode('<script type="application/ld+json">{bad json}</script>')).toBeNull()
    expect(
      extractVoiceEpisode(
        `<script type="application/ld+json">${JSON.stringify({ '@type': 'PodcastEpisode', name: 'x', associatedMedia: {} })}</script>`,
      ),
    ).toBeNull()
    expect(extractVoiceEpisode('<html>no ld</html>')).toBeNull()
  })
})

describe('fetchJfnEpisodes', () => {
  it('回のページは一度取得したら覚えて、次は一覧だけを取り直す', async () => {
    const ld = JSON.stringify({
      '@type': 'PodcastEpisode',
      name: 'ep',
      associatedMedia: { contentUrl: 'https://a/x.mp3' },
    })
    const opened: string[] = []
    const fetchPage = async (url: string) => {
      opened.push(url)
      return url.endsWith('/voice')
        ? '<a href="/program/777/voice/CACHE00001">1</a>'
        : `<script type="application/ld+json">${ld}</script>`
    }
    const feed = { id: '', name: '番組', url: 'https://jfn-pods.com/program/777' }
    expect(await fetchJfnEpisodes(feed, fetchPage)).toHaveLength(1)
    expect(await fetchJfnEpisodes(feed, fetchPage)).toHaveLength(1)
    expect(opened.filter((u) => u.endsWith('/CACHE00001'))).toHaveLength(1)
  })
})
