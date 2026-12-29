import { describe, expect, it } from 'vitest'
import { hlsOutputName, normalizeToHlsMaster, pickBestHlsVariant, pickBestVariantUrl, sumExtinf } from './hls'

// 実際の Brightcove master 構造に準拠（I-FRAME 行を混在させ、除外されることを確認）。
const VIDEO_MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1387100,CODECS="mp4a.40.2,avc1.4d001f",RESOLUTION=960x540,AUDIO="audio-0"
v0.m3u8
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1387100,RESOLUTION=960x540,URI="if0.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1972300,CODECS="mp4a.40.2,avc1.4d001f",RESOLUTION=960x540,AUDIO="audio-1"
v1.m3u8
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1972300,RESOLUTION=960x540,URI="if1.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=2337500,CODECS="mp4a.40.2,avc1.4d001f",RESOLUTION=1280x720,AUDIO="audio-2"
v2.m3u8
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=2337500,RESOLUTION=1280x720,URI="if2.m3u8"`

const AUDIO_MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-0",NAME="Main",DEFAULT=YES,URI="a0.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=67100,CODECS="mp4a.40.2",AUDIO="audio-0"
a0.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=102300,CODECS="mp4a.40.2",AUDIO="audio-1"
a1.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=137500,CODECS="mp4a.40.2",AUDIO="audio-2"
a2.m3u8`

describe('pickBestHlsVariant', () => {
  it('動画 master は最高BANDWIDTHの変種(720p)を選び isVideo=true。I-FRAME は数えない', () => {
    expect(pickBestHlsVariant(VIDEO_MASTER)).toEqual({ programIndex: 2, isVideo: true })
  })
  it('音声 master は最高BANDWIDTH変種を選び isVideo=false', () => {
    expect(pickBestHlsVariant(AUDIO_MASTER)).toEqual({ programIndex: 2, isVideo: false })
  })
  it('変種行が無い(メディアプレイリスト)は programIndex=null', () => {
    const media = '#EXTM3U\n#EXT-X-VERSION:4\n#EXTINF:10.0,\nseg0.ts'
    expect(pickBestHlsVariant(media)).toEqual({ programIndex: null, isVideo: false })
  })
})

describe('pickBestVariantUrl', () => {
  it('最大BANDWIDTH変種の絶対URLを返す（相対は baseUrl で解決）', () => {
    const r = pickBestVariantUrl(VIDEO_MASTER, 'https://cdn.example.com/live/master.m3u8?t=1')
    expect(r).toEqual({ url: 'https://cdn.example.com/live/v2.m3u8', isVideo: true })
  })
  it('音声 master は isVideo=false', () => {
    expect(pickBestVariantUrl(AUDIO_MASTER, 'https://cdn.example.com/a/master.m3u8')?.isVideo).toBe(false)
  })
  it('変種行が無ければ null', () => {
    expect(pickBestVariantUrl('#EXTM3U\n#EXTINF:10,\nseg.ts', 'https://x/m.m3u8')).toBeNull()
  })
  it('変種行の後にコメント/空行が挟まっても次の URI 行を拾う', () => {
    const m = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=640x360\n#comment\n\nlow.m3u8'
    expect(pickBestVariantUrl(m, 'https://x/dir/master.m3u8')).toEqual({
      url: 'https://x/dir/low.m3u8',
      isVideo: true,
    })
  })
  it('末尾の変種行の後に URI が無ければ採用しない（null）', () => {
    expect(
      pickBestVariantUrl('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=640x360', 'https://x/m.m3u8'),
    ).toBeNull()
  })
})

describe('pickBestHlsVariant (実 TBS Wowza master)', () => {
  // streams.tbs.co.jp/flvfiles/_definst_/…/playlist.m3u8 の実レスポンス（単一変種・RESOLUTION あり）
  const TBS_MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=419298,CODECS="avc1.64002a,mp4a.40.2",RESOLUTION=480x272
chunklist_w1545672256.m3u8`
  it('単一変種でも programIndex=0・isVideo=true を返す', () => {
    expect(pickBestHlsVariant(TBS_MASTER)).toEqual({ programIndex: 0, isVideo: true })
  })
})

describe('sumExtinf（進捗%の分母＝総尺秒）', () => {
  it('#EXTINF を合計して四捨五入（秒）', () => {
    const media = '#EXTM3U\n#EXTINF:10.007800,\nplay0.ts\n#EXTINF:9.984589,\nplay1.ts\n#EXTINF:5,\nplay2.ts'
    expect(sumExtinf(media)).toBe(25) // 10.0078+9.984589+5 = 24.99 → 25
  })
  it('#EXTINF が無ければ 0', () => {
    expect(sumExtinf('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8')).toBe(0)
  })
})

describe('normalizeToHlsMaster', () => {
  it('DASH manifest.mpd は同ベースの playlist.m3u8 に読み替える', () => {
    expect(
      normalizeToHlsMaster(
        'https://streams.tbs.co.jp/flvfiles/_definst_/anime/hidamari/hidamari4_radio14.mp4/manifest.mpd',
      ),
    ).toBe('https://streams.tbs.co.jp/flvfiles/_definst_/anime/hidamari/hidamari4_radio14.mp4/playlist.m3u8')
  })
  it('クエリ/署名トークンは保持する', () => {
    expect(normalizeToHlsMaster('https://x/v.mp4/manifest.mpd?token=abc')).toBe(
      'https://x/v.mp4/playlist.m3u8?token=abc',
    )
  })
  it('前後空白は trim する', () => {
    expect(normalizeToHlsMaster('  https://x/v.mp4/manifest.mpd  ')).toBe('https://x/v.mp4/playlist.m3u8')
  })
  it('HLS(m3u8) や未知の .mpd はそのまま（触らない）', () => {
    expect(normalizeToHlsMaster('https://x/master.m3u8?t=1')).toBe('https://x/master.m3u8?t=1')
    // manifest.mpd 以外の .mpd は HLS 版の在処が不明なので変更しない
    expect(normalizeToHlsMaster('https://x/stream.mpd')).toBe('https://x/stream.mpd')
  })
})

describe('hlsOutputName', () => {
  it('動画は .mp4 / 音声は .m4a、禁止文字は _ に、空なら hls', () => {
    expect(hlsOutputName('my video', true)).toBe('my_video.mp4')
    expect(hlsOutputName('会員ラジオ 2026/07', false)).toBe('会員ラジオ_2026_07.m4a')
    expect(hlsOutputName('', true)).toBe('hls.mp4')
  })
})
