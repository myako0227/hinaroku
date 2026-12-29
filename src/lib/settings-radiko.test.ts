import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getOutputDir, openDb, setOutputDir } from './db'

describe('保存先フォルダ設定（UI管理）', () => {
  it('未設定なら fallback（config.yaml の output_dir）を返す', () => {
    const db = openDb(':memory:')
    expect(getOutputDir(db, 'C:/fallback')).toBe('C:/fallback')
    db.close()
  })

  it('設定すると設定値（trim済）を返し、空文字で保存すると fallback に戻る', () => {
    const db = openDb(':memory:')
    setOutputDir(db, '  D:/rec  ')
    expect(getOutputDir(db, 'C:/fallback')).toBe('D:/rec')
    setOutputDir(db, '')
    expect(getOutputDir(db, 'C:/fallback')).toBe('C:/fallback')
    db.close()
  })

  it('subdir を渡すと「保存先/種類サブフォルダ」を返す', () => {
    const db = openDb(':memory:')
    setOutputDir(db, 'D:/rec')
    expect(getOutputDir(db, 'C:/fallback', 'らじる聴き逃し')).toBe(join('D:/rec', 'らじる聴き逃し'))
    db.close()
  })
})
