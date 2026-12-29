import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from './config'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hinaroku-config-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('loadConfig', () => {
  it('config.yaml が無くても既定値で読める（保存先は ./recordings）', () => {
    const config = loadConfig(join(dir, 'config.yaml'))
    expect(config.output_dir).toBe(resolve(process.cwd(), 'recordings'))
    expect(config.radiko.stations).toEqual([])
    expect(config.nhk.services).toEqual(['r1'])
    expect(config.tools.ffmpeg_path).toBe('ffmpeg')
  })

  it('config.yaml の指定は既定値より優先される', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, "output_dir: 'D:/rec'\nradiko:\n  stations: [TBS]\n", 'utf8')
    const config = loadConfig(path)
    expect(config.output_dir).toBe('D:/rec')
    expect(config.radiko.stations).toEqual(['TBS'])
  })

  it('空のファイルでも既定値で読める', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, '', 'utf8')
    expect(loadConfig(path).output_dir).toBe(resolve(process.cwd(), 'recordings'))
  })

  it('値が不正なら分かる例外にする', () => {
    const path = join(dir, 'config.yaml')
    writeFileSync(path, "output_dir: ''\n", 'utf8')
    expect(() => loadConfig(path)).toThrow('config.yaml の内容が不正です')
  })
})
