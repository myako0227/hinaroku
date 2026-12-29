import { describe, expect, test } from 'vitest'
import { effectiveRadikoPlan, planForLogin, planHasAreaFree, savablePastDays } from './radiko-plan'

describe('savablePastDays', () => {
  test.each([
    ['free', 7, null],
    ['areafree', 7, 7],
    ['timefree30', 30, null],
    ['double', 30, 30],
  ] as const)('%s は地域内 %s 日・地域外 %s', (plan, home, outside) => {
    expect(savablePastDays(plan, true)).toBe(home)
    expect(savablePastDays(plan, false)).toBe(outside)
  })
})

describe('effectiveRadikoPlan', () => {
  test('ログイン情報がなければ無料扱い', () => {
    expect(effectiveRadikoPlan('double', false)).toBe('free')
  })
  test('プラン未設定でログイン情報があればエリアフリー', () => {
    expect(effectiveRadikoPlan(null, true)).toBe('areafree')
  })
  test('保存したプランを使う', () => {
    expect(effectiveRadikoPlan('timefree30', true)).toBe('timefree30')
    expect(planHasAreaFree('timefree30')).toBe(false)
  })
})

describe('planForLogin', () => {
  test('エリアフリーの有無を反映し、30 日の選択は残す', () => {
    expect(planForLogin(null, true)).toBe('areafree')
    expect(planForLogin('timefree30', true)).toBe('double')
    expect(planForLogin('double', false)).toBe('timefree30')
    expect(planForLogin('areafree', false)).toBe('free')
  })
})
