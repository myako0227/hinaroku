import { describe, expect, it } from 'vitest'
import { podcastFileName, sanitizeFileName, sanitizeForFilename } from './downloader'

describe('sanitizeFileName', () => {
  it('Windows 禁止文字・空白を _ に潰す', () => {
    expect(sanitizeFileName('a/b:c?d*e|f')).toBe('a_b_c_d_e_f')
    expect(sanitizeFileName('第10回  ゲスト')).toBe('第10回_ゲスト')
  })
  it('前後のドット/アンダースコアを除く（ハイフンは保持）', () => {
    expect(sanitizeFileName('  .name.  ')).toBe('name')
    expect(sanitizeFileName('BRAND-NEW')).toBe('BRAND-NEW')
  })
})

describe('sanitizeForFilename（保存名フォーマット用・空白と日本語を保持）', () => {
  it('禁止文字だけ空白に置換し、空白は 1 個に畳む', () => {
    expect(sanitizeForFilename('a/b:c?d*e|f')).toBe('a／b：c？d＊e｜f')
    expect(sanitizeForFilename('第208回　「これ」')).toBe('第208回 「これ」') // 全角空白→半角1個、「」保持
  })
  it('末尾のドット/空白を除去する', () => {
    expect(sanitizeForFilename('  タイトル.  ')).toBe('タイトル')
  })
})

describe('podcastFileName（統一フォーマット {番組} {エピソード} [{配信日}]）', () => {
  it('回数・番組・エピソード・配信日が揃う', () => {
    expect(
      podcastFileName({
        url: 'https://traffic.megaphone.fm/ABC.mp3?x=1',
        outputDir: '/out',
        feedId: 'tfm-hitoiki',
        programTitle: 'ローソン presents サンプル46のほっとひといき！',
        ft: '20260703115000',
        title: '#223 楽屋を出るのが遅いメンバーは？',
      }),
    ).toBe('ローソン presents サンプル46のほっとひといき！ #223 楽屋を出るのが遅いメンバーは？ [20260703].mp3')
  })

  it('第◯回「…」形式（放送回数は先頭に足さない）', () => {
    expect(
      podcastFileName({
        url: 'https://x/a.mp3',
        outputDir: '/out',
        feedId: 'f',
        programTitle: 'ベルク presents サンプル46の余計な事までやりましょう',
        ft: '20240920200000',
        title: '第208回 「これ以上掘り下げられると私はとんでもない人間ってバレます」',
      }),
    ).toBe(
      'ベルク presents サンプル46の余計な事までやりましょう 第208回 「これ以上掘り下げられると私はとんでもない人間ってバレます」 [20240920].mp3',
    )
  })

  it('放送回数が無ければ先頭に出さない（番組 エピソード [配信日]）', () => {
    expect(
      podcastFileName({
        url: 'https://x/a.mp3',
        outputDir: '/out',
        feedId: 'f',
        programTitle: '松田好花のオールナイトニッポン0(ZERO)',
        ft: '20260708050000',
        title: '2026/06/30 松田好花のオールナイトニッポン0(ZERO)',
      }),
    ).toBe('松田好花のオールナイトニッポン0(ZERO) 2026／06／30 松田好花のオールナイトニッポン0(ZERO) [20260708].mp3')
  })

  it('配信日が無ければ [配信日] を出さない / エピソード名が空なら出さない', () => {
    expect(
      podcastFileName({
        url: 'https://x/a.mp3',
        outputDir: '/o',
        feedId: 'f',
        programTitle: '番組',
        ft: '',
        title: '#5 回',
      }),
    ).toBe('番組 #5 回.mp3')
    expect(
      podcastFileName({
        url: 'https://x/a.mp3',
        outputDir: '/o',
        feedId: 'f',
        programTitle: '番組',
        ft: '20260101000000',
        title: '',
      }),
    ).toBe('番組 [20260101].mp3')
  })

  it('programTitle 無しは feedId で代替、拡張子はURL末尾（無ければ .mp3）', () => {
    expect(podcastFileName({ url: 'https://x/stream', outputDir: '/o', feedId: 'my-feed', ft: '', title: '' })).toBe(
      'my-feed.mp3',
    )
  })
})
