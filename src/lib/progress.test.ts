import { describe, expect, it } from 'vitest'
import { progressOf } from './progress'

const program = { ft: '20261228100000', to_time: '20261228110000' }

describe('progressOf', () => {
  it('放送中は経過した割合と残り分数を返す', () => {
    expect(progressOf(program, new Date(2026, 11, 28, 10, 15))).toEqual({ percent: 25, restMinutes: 45 })
  })

  it('放送後は 100% で止まる', () => {
    expect(progressOf(program, new Date(2026, 11, 28, 12, 0))).toEqual({ percent: 100, restMinutes: 0 })
  })

  it('時刻が読めなければ null', () => {
    expect(progressOf({ ft: '', to_time: '' }, new Date())).toBeNull()
  })
})
