import { describe, expect, test } from 'vitest'
import { openDb, setOutputDir } from './db'
import { isSetupCompleted, markSetupCompleted } from './initial-state'

describe('isSetupCompleted', () => {
  test('ウィザードの途中で設定を保存しただけでは完了にならない', () => {
    const db = openDb(':memory:')
    setOutputDir(db, 'D:/radio')
    expect(isSetupCompleted(db)).toBe(false)
  })

  test('完了を記録すると完了になる', () => {
    const db = openDb(':memory:')
    markSetupCompleted(db)
    expect(isSetupCompleted(db)).toBe(true)
  })
})
