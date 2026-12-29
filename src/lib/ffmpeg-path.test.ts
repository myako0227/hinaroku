import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bundledFfmpegPath, resolveFfmpegPath } from './ffmpeg-path'

const bin = join('C:', 'tools', 'bin')
const env = { PATH: bin }
const has =
  (...files: string[]) =>
  (path: string) =>
    files.includes(path)

describe('resolveFfmpegPath', () => {
  it('設定で指定されたパスはそのまま使う', () => {
    expect(resolveFfmpegPath('D:/ffmpeg.exe', env, has(bundledFfmpegPath()))).toBe('D:/ffmpeg.exe')
  })

  it('利用者の ffmpeg が PATH にあれば、そちらを使う', () => {
    expect(resolveFfmpegPath('ffmpeg', env, has(join(bin, 'ffmpeg.exe'), bundledFfmpegPath()))).toBe('ffmpeg')
  })

  it('PATH に無ければ、このフォルダに置いたものを使う', () => {
    expect(resolveFfmpegPath('ffmpeg', env, has(bundledFfmpegPath()))).toBe(bundledFfmpegPath())
  })

  it('どちらも無ければ ffmpeg のまま', () => {
    expect(resolveFfmpegPath('ffmpeg', env, has())).toBe('ffmpeg')
  })
})
