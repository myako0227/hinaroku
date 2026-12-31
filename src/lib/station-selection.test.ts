import { describe, expect, it } from 'vitest'
import { mergeStations } from './station-selection'

describe('mergeStations', () => {
  it.each([
    ['画面に出ていない局は残す', ['TBS', 'STV'], ['TBS', 'LFR'], ['TBS', 'LFR'], ['STV', 'TBS', 'LFR']],
    ['画面で外した局は消える', ['TBS', 'STV'], ['TBS', 'STV'], ['TBS'], ['TBS']],
    ['出ている対象局が無ければ、触らず保存しても変わらない', ['STV'], ['TBS'], [], ['STV']],
    ['局の一覧が出ていなければ、変えない', ['TBS', 'STV'], [], [], ['TBS', 'STV']],
    ['出ていた局をすべて外すと全局', ['TBS', 'STV'], ['TBS'], [], []],
    ['全局から選ぶ', [], ['TBS'], ['TBS'], ['TBS']],
  ])('%s', (_label, before, shown, checked, expected) => {
    expect(mergeStations(before, shown, checked)).toEqual(expected)
  })
})
