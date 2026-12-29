import { describe, expect, it } from 'vitest'
import { openDb, setOutputDir } from './db'
import { ensureDefaultOutputDir } from './output-dir'

describe('ensureDefaultOutputDir', () => {
  it('保存先を設定していないときだけ、初期値のフォルダを作る', () => {
    const db = openDb(':memory:')
    const made: string[] = []

    ensureDefaultOutputDir(db, 'app/recordings', (dir) => made.push(dir))
    setOutputDir(db, 'D:/radio')
    ensureDefaultOutputDir(db, 'app/recordings', (dir) => made.push(dir))

    expect(made).toEqual(['app/recordings'])
    db.close()
  })
})
