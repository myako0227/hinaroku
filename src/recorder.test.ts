import { describe, expect, it } from 'vitest'
import { buildHlsFfmpegArgs } from './recorder'

describe('buildHlsFfmpegArgs', () => {
  const base = { url: 'https://example.com/master.m3u8', outputPath: 'C:/out/x.m4a', withProgress: false }

  // 回帰ガード: これを外すと WebVTT 字幕を含む配信（字幕付きの配信）で
  // 「Could not find tag for codec webvtt」により ffmpeg が異常終了し、保存が丸ごと失敗する。
  it('字幕を常に無効化する（-sn）', () => {
    expect(buildHlsFfmpegArgs({ ...base, programIndex: 2 })).toContain('-sn')
    expect(buildHlsFfmpegArgs({ ...base, programIndex: null })).toContain('-sn')
  })

  it('program 指定があれば -map 0:p:N を入れ、無ければ入れない', () => {
    expect(buildHlsFfmpegArgs({ ...base, programIndex: 2 })).toEqual([
      '-y',
      '-nostdin',
      '-i',
      base.url,
      '-map',
      '0:p:2',
      '-sn',
      '-c',
      'copy',
      base.outputPath,
    ])
    expect(buildHlsFfmpegArgs({ ...base, programIndex: null })).not.toContain('-map')
  })

  it('ヘッダは CRLF 区切りで -headers に渡す', () => {
    const args = buildHlsFfmpegArgs({ ...base, programIndex: null, headers: { Referer: 'https://example.com/' } })
    expect(args[args.indexOf('-headers') + 1]).toBe('Referer: https://example.com/\r\n')
  })

  it('進捗ありのときだけ -progress を付ける', () => {
    expect(buildHlsFfmpegArgs({ ...base, programIndex: null, withProgress: true })).toContain('-progress')
    expect(buildHlsFfmpegArgs({ ...base, programIndex: null })).not.toContain('-progress')
  })
})
