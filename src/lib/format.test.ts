import { describe, expect, it } from 'vitest'
import { upcomingDates } from './format'

describe('upcomingDates', () => {
  it('今日から 7 日分を、月と年をまたいで返す', () => {
    const dates = upcomingDates(new Date(2026, 11, 28, 23, 0))
    expect(dates).toHaveLength(7)
    expect(dates[0]).toBe('20261228')
    expect(dates.at(-1)).toBe('20270103')
  })
})
