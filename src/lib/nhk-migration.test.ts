import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addKeyword, listKeywords, openDb, setKeywordStations } from './db'

describe('NHK の対象局の移行', () => {
  it('以前の r1・r3 は radiko の局ID（聴取エリアの NHK AM）に置き換える', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hinaroku-test-'))
    const path = join(dir, 'db.sqlite')
    const before = openDb(path)
    before.prepare("UPDATE settings SET value = ? WHERE key = 'nhk_areas'").run('["270"]')
    setKeywordStations(before, addKeyword(before, 'ニュース').id, ['r1', 'r3', 'TBS'])
    before.close()

    const after = openDb(path)
    expect(listKeywords(after)[0].stations).toEqual(['JOBK', 'JOAK-FM', 'TBS'])
    after.close()
    rmSync(dir, { recursive: true, force: true })
  })
})
