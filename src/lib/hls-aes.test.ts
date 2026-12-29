import { describe, expect, it } from 'vitest'
import { ivForSequence, parseMediaPlaylist } from './hls-aes'

const BASE = 'https://cdn.example.com/mediaplaylist/x/720p.m3u8?session_id=S'

describe('parseMediaPlaylist', () => {
  it('AES-128 の鍵・IV無し・相対セグメントを解決する', () => {
    const text = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-MEDIA-SEQUENCE:1',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/key?session_id=S"',
      '#EXTINF:10,',
      'seg_00001.ts',
      '#EXTINF:10,',
      'seg_00002.ts',
      '#EXT-X-ENDLIST',
    ].join('\n')
    const r = parseMediaPlaylist(text, BASE)
    expect(r.key?.uri).toBe('https://cdn.example.com/key?session_id=S')
    expect(r.key?.iv).toBeNull()
    expect(r.mediaSequence).toBe(1)
    expect(r.segmentUrls).toEqual([
      'https://cdn.example.com/mediaplaylist/x/seg_00001.ts',
      'https://cdn.example.com/mediaplaylist/x/seg_00002.ts',
    ])
  })

  it('明示 IV を 16byte で取り込む', () => {
    const text = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k",IV=0x00000000000000000000000000000001\n#EXTINF:10,\na.ts'
    const r = parseMediaPlaylist(text, BASE)
    expect(r.key?.iv?.length).toBe(16)
    expect(r.key?.iv?.[15]).toBe(1)
  })

  it('AES-128 以外の暗号方式は復号不可として throw', () => {
    const text = '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXTINF:10,\na.ts'
    expect(() => parseMediaPlaylist(text, BASE)).toThrow()
  })

  it('暗号なし(METHOD=NONE 相当)は key=null', () => {
    const text = '#EXTM3U\n#EXTINF:10,\na.ts'
    expect(parseMediaPlaylist(text, BASE).key).toBeNull()
  })

  it('MEDIA-SEQUENCE が非数値なら 0', () => {
    const r = parseMediaPlaylist('#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:abc\n#EXTINF:10,\na.ts', BASE)
    expect(r.mediaSequence).toBe(0)
  })

  it('鍵 URI 欠落の AES-128 は throw（フェイルファスト）', () => {
    expect(() => parseMediaPlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\n#EXTINF:10,\na.ts', BASE)).toThrow()
  })

  it('途中で鍵 URI が変わる（ローテーション）は throw', () => {
    const t =
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k1"\n#EXTINF:10,\na.ts\n#EXT-X-KEY:METHOD=AES-128,URI="k2"\n#EXTINF:10,\nb.ts'
    expect(() => parseMediaPlaylist(t, BASE)).toThrow()
  })

  it('同一鍵 URI の再掲は許容する', () => {
    const t =
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k1"\n#EXTINF:10,\na.ts\n#EXT-X-KEY:METHOD=AES-128,URI="k1"\n#EXTINF:10,\nb.ts'
    expect(parseMediaPlaylist(t, BASE).segmentUrls).toHaveLength(2)
  })
})

describe('ivForSequence', () => {
  it('連番を 16byte big-endian（下位4byteのみ）にする', () => {
    const iv1 = ivForSequence(1)
    expect(iv1.length).toBe(16)
    expect(iv1[15]).toBe(1)
    expect(iv1[14]).toBe(0)
    expect([...ivForSequence(256)].slice(12)).toEqual([0, 0, 1, 0])
  })
})
